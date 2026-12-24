/**
 * TikTok glyph drawn as an outline so it sits with the footer's Lucide icons (Lucide ships no
 * TikTok icon). Path: Tabler Icons « brand-tiktok » (MIT). Decorative: label the link instead.
 */
export function TiktokIcon({ className, strokeWidth = 1.6 }: { className?: string; strokeWidth?: number }) {
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
			aria-hidden="true"
			focusable="false"
		>
			<path d="M21 7.917v4.034a9.948 9.948 0 0 1 -5 -1.951v4.5a6.5 6.5 0 1 1 -8 -6.326v4.326a2.5 2.5 0 1 0 4 2v-11.5h4.083a6.005 6.005 0 0 0 4.917 4.917z" />
		</svg>
	);
}
