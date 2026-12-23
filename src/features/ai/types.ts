import type {
  GraphValidationResult,
  PipelineEdgeDef,
  PipelineGraphDef,
  PipelineNodeDef,
} from '../../server/domain/dag-engine';
import type { SqlAnalysisResult } from '../../server/domain/sql-reverse-engineer';
import type {
  DestinationSpec,
  FourLevelValidationReport,
  GeneratedSqlPipeline,
} from '../../server/domain/sql-component-mapper';
import type { GraphDiffSummary } from '../../server/domain/ai-platform-intel';

export type {
  PipelineNodeDef,
  PipelineEdgeDef,
  PipelineGraphDef,
  GraphValidationResult,
  SqlAnalysisResult,
  DestinationSpec,
  FourLevelValidationReport,
  GeneratedSqlPipeline,
  GraphDiffSummary,
};

export interface AiStatusDTO {
  configured: boolean;
  provider: string;
  model: string;
  componentCount: number;
  sqlEngine: string;
}

export interface AiConnectionSummaryDTO {
  id: number;
  tenantId: number;
  name: string;
  type: string;
  role: string;
  databaseName: string;
  defaultSchema: string;
  status: string;
}

export interface AiContextDTO {
  connections: AiConnectionSummaryDTO[];
  assetsCount: number;
  viewsCount: number;
  pipelinesCount: number;
  componentsCount: number;
  activePipeline: {
    id: number;
    name: string;
    code: string;
    status: string;
    nodeCount: number;
  } | null;
}

export interface AiConversationSummaryDTO {
  id: string;
  title: string;
  pipelineId: number | null;
  messageCount: number;
  updatedAt: string;
}

export type AiChatMode =
  | 'auto'
  | 'create_pipeline'
  | 'optimize_pipeline'
  | 'troubleshoot'
  | 'explain_transform'
  | 'monitor_infra'
  | 'generate_sql'
  | 'modify_pipeline'
  | 'search_tags';

export interface AiPipelinePreviewPayload {
  pipelineName: string;
  description?: string;
  graph: PipelineGraphDef;
  validation: GraphValidationResult;
  warnings?: string[];
  model?: string;
}

export interface AiPipelineDiffPayload {
  pipelineId: number;
  pipelineName: string;
  proposedGraph: PipelineGraphDef;
  diff: GraphDiffSummary;
  validation: GraphValidationResult;
  model?: string;
}

export interface AiGeneratedSqlPayload {
  sql: string;
  assumptions?: string[];
  model?: string;
}

export interface AiChatMessageDTO {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  kind?: 'text' | 'pipeline_preview' | 'pipeline_diff' | 'generated_sql' | string;
  payload?: Record<string, unknown>;
}

export interface AiConversationDetailDTO {
  id: string;
  title: string;
  pipelineId: number | null;
  createdAt: string;
  updatedAt: string;
  messages: AiChatMessageDTO[];
}

export interface SourceOverrideInput {
  rawName: string;
  connectionId: number;
  database?: string;
  schema?: string;
  table?: string;
}

export interface SqlAnalyzeResponseDTO {
  analysis: SqlAnalysisResult;
  generated: GeneratedSqlPipeline;
}

export interface CreatedPipelineResponseDTO {
  pipeline: {
    id: number;
    tenantId: number;
    code: string;
    name: string;
    status: string;
  };
  graph: PipelineGraphDef | null;
  validation: GraphValidationResult;
}

export interface ApplyDiffResponseDTO {
  saved: unknown;
  previousGraph: {
    nodes: PipelineNodeDef[];
    edges: PipelineEdgeDef[];
    versionNumber?: number;
  } | null;
  validation: GraphValidationResult;
}
