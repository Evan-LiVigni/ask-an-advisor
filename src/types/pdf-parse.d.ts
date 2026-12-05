/**
 * We import `pdf-parse/lib/pdf-parse.js` directly: the package's index.js runs a debug routine
 * that reads a test PDF from disk when it thinks it is the entry module, which breaks inside
 * Next.js. The library file exposes the same function without that side effect.
 */
declare module 'pdf-parse/lib/pdf-parse.js' {
  interface PdfTextItem {
    str: string;
    transform: number[];
    width?: number;
    height?: number;
  }

  interface PdfTextContent {
    items: PdfTextItem[];
  }

  interface PdfPageData {
    getTextContent(options?: {
      normalizeWhitespace?: boolean;
      disableCombineTextItems?: boolean;
    }): Promise<PdfTextContent>;
  }

  interface PdfParseOptions {
    pagerender?: (pageData: PdfPageData) => Promise<string>;
    max?: number;
    version?: string;
  }

  interface PdfParseResult {
    numpages: number;
    numrender: number;
    info: unknown;
    metadata: unknown;
    text: string;
    version: string;
  }

  function pdfParse(dataBuffer: Buffer, options?: PdfParseOptions): Promise<PdfParseResult>;
  export default pdfParse;
}
