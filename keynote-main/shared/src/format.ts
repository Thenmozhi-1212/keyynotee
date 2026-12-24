// Number and money formatting. Money is whole rupees in the Indian format (Rs 1,00,000).

export const num = (n: number) => n.toLocaleString('en-IN');

/** null or empty → "To quote" (a line with no quote counts as still open) */
export const inr = (n: number | null | undefined) => (n == null ? 'To quote' : 'Rs ' + num(n));

export const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);

export const initials = (name: string) =>
  name
    .split(' ')
    .map((x) => x[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Volunteers and vendors see the last five digits hidden: +91 98765 ●●●●●. Applied by the API, never by CSS. */
export const maskPhone = (p: string) => (p ? p.slice(0, -5) + '•••••' : p);
