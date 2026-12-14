const emailPattern =
  /(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,63}(?![a-z0-9-]|\.[a-z0-9])/gi;
const homePathPattern = /(?:\/(?:Users|home)\/|[a-z]:[\\/]+Users[\\/]+)([\w.-]+)[\\/]/gi;
const publicExample = /^(?:example\.(?:com|net|org)|(?:[\w-]+\.)+(?:example|invalid|test))$/i;
const publicLicense = /(?:^|\/)(?:licen[cs]e(?:\.[\w-]+)?|third_party_licenses\.md)$/i;

export const publicCommitEmail = (email: string): boolean =>
  /^(?:[\w-]+(?:\[bot\])?|\d+\+[\w-]+(?:\[bot\])?)@users\.noreply\.github\.com$/i.test(email) ||
  email.toLowerCase() === "noreply@github.com";

export const highRiskPath = (path: string): boolean =>
  /(?:^|\/)(?:\.env(?:\.(?!example(?:\/|$))[^/]*)?|\.loop|\.DS_Store)(?:\/|$)/i.test(path) ||
  /\.(?:logs?|tgz|sqlite(?:3)?(?:-wal|-shm)?)$/i.test(path);

export const textMatches = (
  text: string,
  path: string,
  includeEmail = true,
): Map<string, number> => {
  const matches = new Map<string, number>();
  const add = (category: string, value: string) => {
    const key = category + "\0" + value;
    matches.set(key, (matches.get(key) ?? 0) + 1);
  };
  for (const [value, user] of text.matchAll(homePathPattern)) {
    if (!/^(?:example|user|username|yourname|your-user|placeholder|fixture|node)$/i.test(user)) {
      add("Local home path", value);
    }
  }
  if (includeEmail && text.includes("@") && !publicLicense.test(path)) {
    for (const [value] of text.matchAll(emailPattern)) {
      const domain = value.slice(value.lastIndexOf("@") + 1);
      if (
        publicExample.test(domain) ||
        publicCommitEmail(value) ||
        /@\d+x\.(?:png|webp|jpe?g)$/i.test(value)
      ) {
        continue;
      }
      add("Email address", value);
    }
  }
  return matches;
};

export const addedCategories = (text: string, path: string, previous = ""): string[] => {
  const baseline = textMatches(previous, path);
  return [
    ...new Set(
      [...textMatches(text, path)]
        .filter(([key, count]) => count > (baseline.get(key) ?? 0))
        .map(([key]) => key.slice(0, key.indexOf("\0"))),
    ),
  ];
};

export const hasHomePath = (text: string): boolean => textMatches(text, "", false).size > 0;
