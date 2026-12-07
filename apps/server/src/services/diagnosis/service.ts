import type { CreateDiagnosisRequest, DiagnosisCard } from '@goodnews/contracts'
import type { DiagnosisRepository } from '../../infra/db/repositories/diagnosis-repository.js'
import type { LlmClient } from '../llm/client.js'
import type { ModelConfigService } from '../model-config/service.js'
import { runDiagnosisPipeline } from './pipeline/run.js'
import type { PipelineOptions } from './pipeline/run.js'

/**
 * 信息分析入口。具体流程见 pipeline/：
 * normalize -> plan -> search -> fetch -> align -> review -> assemble
 */
export class DiagnosisService {
  constructor(
    private readonly repo: DiagnosisRepository,
    private readonly llm: LlmClient,
    private readonly modelConfig: ModelConfigService,
    private readonly dataDir?: string
  ) {}

  async diagnose(
    input: CreateDiagnosisRequest,
    options?: PipelineOptions
  ): Promise<DiagnosisCard> {
    return runDiagnosisPipeline(
      {
        repo: this.repo,
        llm: this.llm,
        modelConfig: this.modelConfig,
        dataDir: this.dataDir
      },
      input,
      options
    )
  }
}