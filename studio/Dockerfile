# syntax=docker/dockerfile:1.7
# MURIDEEN Studio — production image (Next.js standalone server). Build from the repository root:
#   docker build -f studio/Dockerfile .
# Studio reads all its configuration at runtime (no NEXT_PUBLIC_* values), so one image serves
# every environment. GraphQL types come from the pinned Saleor schema snapshot: no Saleor and no
# secret is needed at build time. Run exactly ONE container of this image (in-memory locks).

ARG NODE_IMAGE=node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1 \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

FROM base AS builder
RUN apk add --no-cache libc6-compat && corepack enable
WORKDIR /app

# Studio imports an allowlist of storefront modules (studio/eslint.config.mjs), which resolve
# their packages from the root node_modules: install the whole workspace from the lockfile.
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY studio/package.json ./studio/package.json
RUN HUSKY=0 pnpm install --frozen-lockfile --prefer-offline

COPY tsconfig.json global.d.ts tailwind.config.cjs postcss.config.cjs ./
COPY schema ./schema/
COPY src ./src/
COPY studio ./studio/

ENV SALEOR_SCHEMA_FILE=/app/schema/saleor-3.23.51.graphql
RUN cd studio && NEXT_OUTPUT=standalone pnpm build

# Provisioning tools (deploy/scripts/provision.sh): the workspace sources and dependencies, so the
# provisioning runs Studio's own delivery and « Ma vitrine » operations. Never a long-running service.
FROM builder AS tools
COPY provisioning ./provisioning/
COPY scripts/build-email-templates.mjs ./scripts/build-email-templates.mjs
COPY config/saleor/email-templates ./config/saleor/email-templates/
ENV NODE_ENV=production
USER node
ENTRYPOINT ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./provisioning/register.mjs", "provisioning/provision.ts"]
CMD ["verify"]

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3001
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
# outputFileTracingRoot is the repository root, so the server lives in standalone/studio/.
COPY --from=builder --chown=nextjs:nodejs /app/studio/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/studio/.next/static ./studio/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/studio/public ./studio/public
USER nextjs
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/connexion').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "studio/server.js"]
