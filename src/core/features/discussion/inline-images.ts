export const inlineImageTypes: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export const inlineImageUploadHeader = "X-Vector-Inline-Image";
export const attachmentImageReference = /^attachment:([0-9A-HJKMNP-TV-Z]{26})$/;

export function issueFileUrl(identifier: string, id: string) {
  return `/api/issues/${identifier}/files/${id}`;
}
