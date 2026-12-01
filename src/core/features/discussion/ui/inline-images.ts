import { createContext } from "react";
import { z } from "zod";
import { inlineImageTypes, inlineImageUploadHeader } from "../inline-images";
import type { discussionSchema } from "../schema";

export const IssueMarkdownImages = createContext<{
  identifier: string;
  files?: z.output<typeof discussionSchema>["files"];
} | null>(null);

const uploadReceipt = z.object({
  id: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/),
});

export async function uploadIssueImage(
  identifier: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<string> {
  if (!inlineImageTypes.has(file.type))
    throw new Error("Choose a PNG, JPEG, WebP or GIF image.");
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/issues/${identifier}/files`);
    request.responseType = "json";
    request.setRequestHeader("Content-Type", file.type);
    request.setRequestHeader(inlineImageUploadHeader, "1");
    request.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    request.setRequestHeader("X-File-Name-Encoding", "uri");
    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && total > 0) onProgress(Math.round(100 * loaded / total));
    };
    request.onerror = () => reject(new Error("The upload could not reach Vector."));
    request.onabort = () => reject(new Error("The upload was interrupted."));
    request.onload = () => {
      const receipt = uploadReceipt.safeParse(request.response);
      if (request.status !== 201 || !receipt.success) {
        const message = request.response?.message;
        reject(new Error(typeof message === "string" ? message :
          request.status === 413 ? "The file exceeds the upload or storage limit." :
            `Upload failed (${request.status}).`));
        return;
      }
      window.dispatchEvent(new CustomEvent("vector:discussion-changed", { detail: identifier }));
      resolve(receipt.data.id);
    };
    request.send(file);
  });
}
