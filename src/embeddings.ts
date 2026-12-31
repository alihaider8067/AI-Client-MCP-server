import { env, pipeline } from "@huggingface/transformers";
import { tmpdir } from "node:os";
import { join } from "node:path";

const model = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
export const EMBEDDING_DIMENSIONS = 384;
env.cacheDir = process.env.TRANSFORMERS_CACHE ?? join(tmpdir(), "northwind-transformers");

interface EmbeddingExtractor {
  (input: string[], options: { pooling: "mean"; normalize: true }): Promise<{ tolist(): unknown }>;
}

type CreateEmbeddingPipeline = (
  task: "feature-extraction",
  model: string,
) => Promise<EmbeddingExtractor>;

const createEmbeddingPipeline = pipeline as unknown as CreateEmbeddingPipeline;
let extractorPromise: Promise<EmbeddingExtractor> | undefined;

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const extractor = await (extractorPromise ??= createEmbeddingPipeline("feature-extraction", model));
  const output = await extractor(texts, { pooling: "mean", normalize: true });
  const rawVectors: unknown = output.tolist();

  if (!Array.isArray(rawVectors) || rawVectors.length !== texts.length) {
    throw new Error("Embedding model returned invalid vectors");
  }

  const vectors: number[][] = [];
  for (const rawVector of rawVectors as unknown[]) {
    if (!Array.isArray(rawVector) || rawVector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error("Embedding model returned invalid vectors");
    }
    const vector: number[] = [];
    for (const rawValue of rawVector as unknown[]) {
      if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
        throw new Error("Embedding model returned invalid vectors");
      }
      vector.push(rawValue);
    }
    vectors.push(vector);
  }

  return vectors;
}

export const toVectorLiteral = (vector: number[]) => `[${vector.join(",")}]`;
