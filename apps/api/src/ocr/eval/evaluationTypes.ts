import type { PageImage } from "../ocrTypes.js";

/**
 * Types of the OCR comparison (PaddleOCR and image recognition by Amazon Bedrock).
 * An engine is anything that turns one image of text into text, so both can be
 * scored on the same samples with the same rules.
 */

export const SAMPLE_ORIENTATIONS = ["horizontal", "vertical"] as const;
export type SampleOrientation = (typeof SAMPLE_ORIENTATIONS)[number];

/** What a sample is made of. `policy-body` is the running text of a policy page. */
export const SAMPLE_KINDS = ["name-heading", "policy-body", "ruby"] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];

/**
 * - `SYNTHETIC`: an image drawn by this repository from a text it wrote, so the reference is exact.
 * - `TYPED_REAL_DOCUMENT`: a part of a real document with the text a person typed from the original.
 *   Its images stay local and are sent to Amazon Bedrock only after the transmission gate is open.
 */
export const SAMPLE_ORIGINS = ["SYNTHETIC", "TYPED_REAL_DOCUMENT"] as const;
export type SampleOrigin = (typeof SAMPLE_ORIGINS)[number];

export type EvaluationSample = Readonly<{
  /** The SHA-256 of the PDF a sample was cut from. Only a sample of a real document has one. */
  documentSha256?: string;
  id: string;
  image: PageImage;
  kind: SampleKind;
  orientation: SampleOrientation;
  origin: SampleOrigin;
  /** The true text, in reading order. Characters that cannot be read are written `■` (and count as misses). */
  reference: string;
  /**
   * False while the reference is a draft that nobody checked against the original. A sample with an unverified
   * reference is still run, but the run can never pass on it (the verdict is INCONCLUSIVE).
   */
  referenceVerified: boolean;
}>;

/** What an engine returns for one sample. Page text is never printed; the report holds numbers only. */
export type EngineReading = Readonly<{
  /** Text in reading order, lines joined with a newline. */
  text: string;
  /** Characters the engine said it could not read (`■`). */
  unreadableChars: number;
  /** Token counts from the service, when the engine is billed by tokens. */
  usage?: Readonly<{ inputTokens: number; outputTokens: number }>;
  /** Cost of this one reading in millionths of a dollar: from the token counts, or the worst case when none came back. */
  costMicroUsd: number;
  /** Where the cost came from. Local engines cost nothing but time. */
  costBasis: "LOCAL" | "ACTUAL_TOKENS" | "WORST_CASE";
}>;

export type EngineFailureCode =
  | "ENGINE_FAILED"
  | "ENGINE_UNAVAILABLE"
  | "REFUSED_BY_LIMIT"
  | "RESPONSE_INVALID"
  | "TRANSMISSION_NOT_ALLOWED";

export type EvaluationEngine = Readonly<{
  /** Names the engine, its version, its models and its settings. Part of the report. */
  id: string;
  /** `local` engines never send an image anywhere; `external` engines send it to a service. */
  location: "external" | "local";
  read: (sample: EvaluationSample) => Promise<
    | Readonly<{ ok: true; value: EngineReading }>
    | Readonly<{ ok: false; error: Readonly<{ code: EngineFailureCode }> }>
  >;
}>;
