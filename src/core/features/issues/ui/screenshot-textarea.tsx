import type { ComponentProps } from "react";
import { uploadIssueImage } from "../../discussion/ui/inline-images";
import { MentionTextarea } from "../../notifications/ui/mention-textarea";

export function ScreenshotTextarea({
  identifier,
  ...props
}: Omit<ComponentProps<typeof MentionTextarea>, "uploadImage"> & { identifier: string }) {
  return <MentionTextarea {...props} uploadImage={(file, onProgress) => uploadIssueImage(identifier, file, onProgress)} />;
}
