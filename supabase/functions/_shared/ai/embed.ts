// 384-dimensional embedding helpers (Supabase built-in gte-small).

export const EMBEDDING_MODEL = 'gte-small'
export const EMBEDDING_DIMENSIONS = 384

export interface Embedder {
  readonly modelName: string
  embed(text: string): Promise<number[]>
}

export function toPgVector(values: number[]): string {
  if (values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(`Expected ${EMBEDDING_DIMENSIONS}-dimensional embedding, got ${values.length}`)
  }
  const formatted = values.map((v) => {
    if (!Number.isFinite(v)) throw new Error('Embedding contains non-finite numbers')
    return Number(v.toFixed(7))
  })
  return `[${formatted.join(',')}]`
}

type SupabaseAiGlobal = {
  ai?: {
    Session?: new (model: string) => {
      run(
        input: string,
        opts?: { mean_pool?: boolean; normalize?: boolean },
      ): Promise<number[] | Float32Array>
    }
  }
}

export function createSupabaseGteEmbedder(): Embedder | null {
  const g = globalThis as unknown as { Supabase?: SupabaseAiGlobal }
  const Session = g.Supabase?.ai?.Session
  if (!Session) return null
  const session = new Session(EMBEDDING_MODEL)
  return {
    modelName: EMBEDDING_MODEL,
    async embed(text: string): Promise<number[]> {
      const res = await session.run(text, { mean_pool: true, normalize: true })
      return Array.from(res)
    },
  }
}
