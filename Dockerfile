# syntax=docker/dockerfile:1.7
# MURIDEEN storefront — production image (Next.js standalone server).
#
# One image per environment: NEXT_PUBLIC_* values are inlined by Next.js at build time.
# Code generation uses the pinned Saleor schema snapshot (schema/), so no Saleor is needed for
# it; prerendering does read the target channel from SALEOR_API_URL's Saleor (see
# docs/murideen/DEPLOYMENT.md « Images »). No secret is baked into the image: an optional CA
# for the build-time Saleor is passed as a BuildKit secret and never written to a layer.

ARG NODE_IMAGE=node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1 \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

FROM base AS builder
RUN apk add --no-cache libc6-compat && corepack enable
WORKDIR /app

# Workspace manifests first (the lockfile covers the storefront and Studio).
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY studio/package.json ./studio/package.json
RUN HUSKY=0 pnpm install --frozen-lockfile --filter saleor-storefront --prefer-offline

# Ordered from least likely to most likely to change.
COPY global.d.ts knip.config.ts next.config.js paper-version.json postcss.config.cjs \
     tailwind.config.cjs tsconfig.json .graphqlrc.ts ./
COPY schema ./schema/
COPY messages ./messages/
COPY public ./public/
COPY eslint ./eslint/
COPY src ./src/

ARG NEXT_PUBLIC_SALEOR_API_URL
ARG NEXT_PUBLIC_STOREFRONT_URL
ARG NEXT_PUBLIC_CHECKOUT_URL
ARG NEXT_PUBLIC_DEFAULT_CHANNEL=murideen
ARG STOREFRONT_CHANNELS=murideen
ARG NEXT_PUBLIC_DEFAULT_LOCALE=fr
ARG NEXT_PUBLIC_STOREFRONT_LOCALES=fr
ARG CONTENT_PROVIDER=code
ARG NEXT_PUBLIC_ENABLE_STRIPE_PAYMENTS=false
ENV NEXT_PUBLIC_SALEOR_API_URL=${NEXT_PUBLIC_SALEOR_API_URL} \
    NEXT_PUBLIC_STOREFRONT_URL=${NEXT_PUBLIC_STOREFRONT_URL} \
    NEXT_PUBLIC_CHECKOUT_URL=${NEXT_PUBLIC_CHECKOUT_URL} \
    NEXT_PUBLIC_DEFAULT_CHANNEL=${NEXT_PUBLIC_DEFAULT_CHANNEL} \
    STOREFRONT_CHANNELS=${STOREFRONT_CHANNELS} \
    NEXT_PUBLIC_DEFAULT_LOCALE=${NEXT_PUBLIC_DEFAULT_LOCALE} \
    NEXT_PUBLIC_STOREFRONT_LOCALES=${NEXT_PUBLIC_STOREFRONT_LOCALES} \
    CONTENT_PROVIDER=${CONTENT_PROVIDER} \
    NEXT_PUBLIC_ENABLE_STRIPE_PAYMENTS=${NEXT_PUBLIC_ENABLE_STRIPE_PAYMENTS} \
    SALEOR_SCHEMA_FILE=/app/schema/saleor-3.23.51.graphql

RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    NEXT_OUTPUT=standalone pnpm build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs \
    && mkdir .next && chown nextjs:nodejs .next
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/robots.txt').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
