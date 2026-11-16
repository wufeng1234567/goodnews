import type { FastifyInstance } from 'fastify'
import { evaluationInputSchema, type EvaluationResult, type FactStatus } from '@goodnews/contracts'
import type { EvaluationRepository } from '../../infra/db/repositories/evaluation-repository.js'
import { evaluate } from '../../services/evaluation/engine.js'

const LEGACY_VERDICT: Record<FactStatus, string> = {
  supported: 'true',
  partially_supported: 'partially_true',
  conflicting: 'false',
  insufficient: 'insufficient_evidence',
  unverifiable: 'insufficient_evidence',
  opinion: 'insufficient_evidence'
}

function toLegacy(result: EvaluationResult) {
  return {
    id: result.id,
    input_type: result.platform ? 'social' : 'text',
    source_url: result.sourceUrl,
    article: { title: result.title, url: result.sourceUrl },
    verdict: LEGACY_VERDICT[result.factStatus],
    confidence: result.confidence ?? 0,
    claims: result.claims.map((claim) => ({
      text: claim.text,
      verdict: LEGACY_VERDICT[claim.factStatus],
      evidence_ids: claim.evidenceIds
    })),
    evidence: [] as Array<{ url: string; title: string | null }>,
    reasoning: result.summary,
    warnings: result.warnings,
    limitations: result.limitations,
    created_at: result.createdAt,
    evaluation: result
  }
}

export async function factcheckRoutes(
  app: FastifyInstance,
  repo: EvaluationRepository
): Promise<void> {
  app.post('/factcheck', async (request, reply) => {
    const input = evaluationInputSchema.parse(request.body)
    const result = evaluate(input)
    repo.save(result)
    return reply.code(201).send(toLegacy(result))
  })
}
