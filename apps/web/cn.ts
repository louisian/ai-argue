export function cn(...tokens: (string | undefined)[]) {
  return tokens.filter(Boolean).join(" ");
}
