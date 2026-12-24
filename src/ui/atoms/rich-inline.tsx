import { Fragment } from "react";
import { parseInline } from "@/lib/merchant-settings/storefront";

/**
 * One paragraph of merchant text with `**gras**`, `*italique*` and line breaks. Rendered as
 * React text nodes only (escaped): no HTML, link, script or style can come through.
 */
export function RichInline({ text }: { text: string }) {
	return (
		<>
			{parseInline(text).map((part, index) =>
				"lineBreak" in part ? (
					<br key={index} />
				) : part.bold ? (
					<strong key={index} className="font-semibold">
						{part.text}
					</strong>
				) : part.italic ? (
					<em key={index}>{part.text}</em>
				) : (
					<Fragment key={index}>{part.text}</Fragment>
				),
			)}
		</>
	);
}
