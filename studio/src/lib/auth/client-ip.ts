/**
 * Client IP for login throttling (Studio's limiter and Saleor's, which reads the first valid
 * X-Forwarded-For entry). Trust depends on the hosting platform overwriting
 * X-Forwarded-For / X-Real-IP — see studio/README.md.
 */
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;

export function isValidIp(value: string): boolean {
	return IPV4.test(value) || (value.includes(":") && IPV6.test(value));
}

export function clientIpFromHeaders(headers: Pick<Headers, "get">): string | null {
	const forwarded = headers.get("x-forwarded-for");
	const first = forwarded?.split(",")[0]?.trim();
	if (first && isValidIp(first)) return first;
	const real = headers.get("x-real-ip")?.trim();
	return real && isValidIp(real) ? real : null;
}
