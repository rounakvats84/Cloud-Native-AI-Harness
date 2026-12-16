export interface FileTreeNode {
  name: string;
  path: string;
  type: "folder" | "file";
  children?: FileTreeNode[];
}

interface MutableFolder {
  name: string;
  path: string;
  folders: Map<string, MutableFolder>;
  files: FileTreeNode[];
}

function finalizeFolder(folder: MutableFolder): FileTreeNode[] {
  const childFolders: FileTreeNode[] = Array.from(folder.folders.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((sub) => ({
      name: sub.name,
      path: sub.path,
      type: "folder" as const,
      children: finalizeFolder(sub),
    }));

  const childFiles = [...folder.files].sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  return [...childFolders, ...childFiles];
}

export function buildFileTree(files: Record<string, string>): FileTreeNode[] {
  const root: MutableFolder = {
    name: "",
    path: "",
    folders: new Map(),
    files: [],
  };

  const paths = Object.keys(files).sort();

  for (const rawPath of paths) {
    const cleanPath = rawPath.replace(/^\/+/, "");
    if (!cleanPath) continue;

    const parts = cleanPath.split("/").filter(Boolean);
    let current = root;

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const isFile = i === parts.length - 1;
      const partialPath = parts.slice(0, i + 1).join("/");

      if (isFile) {
        current.files.push({
          name: part,
          path: cleanPath,
          type: "file",
        });
      } else {
        let sub = current.folders.get(part);
        if (!sub) {
          sub = {
            name: part,
            path: partialPath,
            folders: new Map(),
            files: [],
          };
          current.folders.set(part, sub);
        }
        current = sub;
      }
    }
  }

  return finalizeFolder(root);
}
