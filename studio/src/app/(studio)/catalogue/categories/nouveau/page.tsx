import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { idFromNumber, parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import { categoryPaths } from "@studio/lib/categories/rules";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readCategoryTree } from "@studio/lib/services/categories";
import { AccessDenied } from "@studio/ui/access-denied";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { CategoryEditor } from "../category-editor";

export const metadata: Metadata = { title: "Nouvelle catégorie" };

export default async function NewCategoryPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const crumbs = [...breadcrumbsFor("/catalogue/categories"), { label: "Nouvelle catégorie" }];
	if (!allowed) {
		return (
			<>
				<PageHeader title="Nouvelle catégorie" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	}
	const tree = await readCategoryTree(session);
	if (tree.status !== "ok") {
		return (
			<>
				<PageHeader title="Nouvelle catégorie" breadcrumbs={crumbs} />
				{tree.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Catégories indisponibles" description={tree.message} />
				)}
			</>
		);
	}
	const parents = categoryPaths(tree.data);
	const raw = (await searchParams).parent;
	const parentNumber = parseCatalogueNumber(Array.isArray(raw) ? raw[0] : raw);
	const parentId = parentNumber === null ? undefined : idFromNumber("Category", parentNumber);
	const parent = parents.find((option) => option.id === parentId);
	return (
		<>
			<PageHeader
				title={parent ? "Nouvelle sous-catégorie" : "Nouvelle catégorie"}
				description={
					parent
						? `Elle sera rangée dans « ${parent.label} ».`
						: "Une catégorie principale, ou une sous-catégorie si vous choisissez un parent."
				}
				breadcrumbs={crumbs}
			/>
			<CategoryEditor parents={parents} initialParentId={parent?.id} />
		</>
	);
}
