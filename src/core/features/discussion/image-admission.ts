export function matchesImageType(type: string, bytes: Uint8Array): boolean {
  const signature = new TextDecoder().decode(bytes.subarray(0, 12));
  switch (type) {
    case "image/png":
      return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
    case "image/jpeg":
      return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case "image/webp":
      return signature.startsWith("RIFF") && signature.endsWith("WEBP");
    case "image/gif":
      return signature.startsWith("GIF87a") || signature.startsWith("GIF89a");
    default:
      return false;
  }
}
