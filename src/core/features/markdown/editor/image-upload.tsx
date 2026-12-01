import { useEffect, useRef, useState } from "react";

export type UploadImage = (file: File, onProgress: (percent: number) => void) => Promise<string>;

export function imageMarkdown(file: File, id: string) {
  const alt = file.name.replace(/[\x00-\x1f\x7f]/g, " ").replace(/[\\\[\]&|*_<~`@]/g, "\\$&");
  return `![${alt}](attachment:${id})`;
}

export function useImageUpload(uploadImage?: UploadImage, onUploadingChange?: (uploading: boolean) => void) {
  const [progress, setProgress] = useState<{ name: string; percent: number }[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function upload(files: File[], settle: (markdown: string | undefined) => void) {
    if (!uploadImage || pending.current) return;
    pending.current = true;
    onUploadingChange?.(true);
    setErrors([]);
    setProgress(files.map(file => ({ name: file.name, percent: 0 })));
    try {
      const results = await Promise.allSettled(files.map(async (file, index) => {
        const id = await uploadImage(file, percent => {
          if (mounted.current)
            setProgress(previous => previous.map((item, i) => i === index ? { ...item, percent } : item));
        });
        return imageMarkdown(file, id);
      }));
      if (!mounted.current) return;
      const inserted = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      settle(inserted.length ? inserted.join(" ") : undefined);
      setErrors(results.flatMap((result, index) => result.status === "rejected"
        ? [`${files[index].name}: ${result.reason instanceof Error ? result.reason.message : "Upload failed."}`]
        : []));
    } finally {
      pending.current = false;
      if (mounted.current) {
        setProgress([]);
        onUploadingChange?.(false);
      }
    }
  }

  return {
    pending,
    uploading: progress.length > 0,
    upload,
    panel: <>
      {progress.length > 0 && <span className="markdown-editor-notice" role="status">
        {progress.map(({ name, percent }, index) => <span key={index}>
          Uploading {name} <progress aria-label={`Uploading ${name}`} max={100} value={percent} />
        </span>)}
      </span>}
      {errors.length > 0 && <span className="markdown-editor-notice" role="alert">{errors.join(" ")}</span>}
    </>,
  };
}
