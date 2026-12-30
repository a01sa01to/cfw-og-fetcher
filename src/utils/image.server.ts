import { detectXml } from "@file-type/xml";
import { FileTypeParser } from "file-type";
import imageSizeLib from "image-size";

const fileTypeParser = new FileTypeParser({ customDetectors: [detectXml] });

export const mimeType = async (buf: Uint8Array) => {
	const fileType = await fileTypeParser.fromBuffer(buf);
	return fileType?.mime;
};

export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 25_000_000;

export const validateImageDimensions = (dimension: {
	width?: number;
	height?: number;
}): { width: number; height: number } => {
	const { width, height } = dimension;
	if (
		typeof width !== "number" ||
		typeof height !== "number" ||
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		width <= 0 ||
		height <= 0 ||
		width > MAX_IMAGE_DIMENSION ||
		height > MAX_IMAGE_DIMENSION ||
		width * height > MAX_IMAGE_PIXELS
	) {
		throw new Error(
			`Invalid or oversized image dimensions: ${width}x${height}`,
		);
	}
	return { width, height };
};

export const imageSize = (buf: Uint8Array) => {
	const dimension = imageSizeLib(buf);
	return dimension;
};

export const supportedImageMimeTypes = [
	"image/svg+xml",
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/avif",
];

export const safeFallbackFaviconMimeTypes = [
	"image/x-icon",
	"image/vnd.microsoft.icon",
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/avif",
	"image/gif",
];
