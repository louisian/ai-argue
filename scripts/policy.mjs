import fs from "node:fs";
import path from "node:path";
for (const file of fs.readdirSync("apps/web", { recursive: true })) {
  if (!/\.[jt]sx?$/.test(file) || file.startsWith("dist")) continue;
  const text = fs.readFileSync(path.join("apps/web", file), "utf8");
  if (
    /from\s+["'](?:antd|@ant-design)|<Card\b|\/ui\/card|dangerouslySetInnerHTML|<small[^>]*className=["'](?:hint|help)/.test(
      text,
    )
  )
    throw Error("UI policy violation in " + file);
}
