import type { OpenTransmissionGate } from "../vision/transmissionGate.js";
import type { VisionError, VisionTranscriber } from "../vision/visionTranscriber.js";
import type { EngineFailureCode, EvaluationEngine } from "./evaluationTypes.js";

/**
 * Image recognition by Amazon Bedrock as an engine of the comparison. It sends a picture to an external
 * service, so it is built to refuse by default:
 *
 *  - a picture drawn by this repository (a `SYNTHETIC` sample) may be sent, because the run was approved as a plan;
 *  - a picture cut from a real document is sent only when the engine was given an open gate for that very
 *    document (its SHA-256) and this model (`evaluateTransmissionGate`). Without it the sample is answered
 *    `TRANSMISSION_NOT_ALLOWED` and nothing is sent.
 */

function failureCodeOf(error: VisionError): EngineFailureCode {
  switch (error.code) {
    case "REFUSED_BY_LIMIT":
      return "REFUSED_BY_LIMIT";
    case "CONFIG_NOT_READY":
      return "ENGINE_UNAVAILABLE";
    case "RESPONSE_INVALID":
    case "TRUNCATED":
      return "RESPONSE_INVALID";
    default:
      return "ENGINE_FAILED";
  }
}

export function createBedrockEvaluationEngine(
  transcriber: VisionTranscriber,
  options: Readonly<{
    /** Open gates, by the SHA-256 of the document. None by default: no real document is sent. */
    gates?: readonly OpenTransmissionGate[];
  }> = {},
): EvaluationEngine {
  const gates = options.gates ?? [];

  return {
    id: transcriber.id,
    location: "external",
    async read(sample) {
      if (sample.origin !== "SYNTHETIC") {
        const open = gates.some(
          (gate) =>
            gate.kind === "TRANSMISSION_GATE_OPEN" &&
            gate.modelId === transcriber.modelId &&
            sample.documentSha256 !== undefined &&
            gate.sha256 === sample.documentSha256,
        );
        if (!open) {
          return { ok: false, error: { code: "TRANSMISSION_NOT_ALLOWED" } };
        }
      }

      const transcribed = await transcriber.transcribe(sample.image, { orientation: sample.orientation });
      if (!transcribed.ok) {
        return { ok: false, error: { code: failureCodeOf(transcribed.error) } };
      }
      const { costBasis, costMicroUsd, text, transcription, usage } = transcribed.value;
      return {
        ok: true,
        value: {
          costBasis,
          costMicroUsd,
          text,
          unreadableChars: transcription.unreadableChars,
          ...(usage === undefined ? {} : { usage }),
        },
      };
    },
  };
}
