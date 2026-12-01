import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { attachmentImageReference } from "./inline-images";

export function inlineAttachmentImages(markdown: string) {
  const root = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const images: { id: string; start: number; end: number }[] = [];
  function visit(node: (typeof root.children)[number] | typeof root) {
    if (node.type === "image") {
      const id = attachmentImageReference.exec(node.url)?.[1];
      const start = node.position?.start.offset, end = node.position?.end.offset;
      if (id && start !== undefined && end !== undefined) images.push({ id, start, end });
    }
    if ("children" in node) node.children.forEach(visit);
  }
  visit(root);
  return images;
}
