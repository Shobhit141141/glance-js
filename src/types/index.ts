export interface Route {
  method: string;
  path: string;
  fullPath: string;
  sourceFile: string;
  lineNumber: number;
  handler: string;
  requestShape?: RequestShape;
  validation?: ValidationSchema;
  examples?: ExampleRequest;
  curlCommand?: string;
  confidence: ConfidenceScore;
}

export interface RequestShape {
  body?: Record<string, FieldInfo>;
  query?: Record<string, FieldInfo>;
  params?: Record<string, FieldInfo>;
}

export interface FieldInfo {
  type: string;
  required: boolean;
  description?: string;
  constraints?: FieldConstraints;
}

export interface FieldConstraints {
  min?: number;
  max?: number;
  enum?: string[];
  pattern?: string;
  format?: string;
}

export interface ValidationSchema {
  body?: ZodSchema;
  query?: ZodSchema;
  params?: ZodSchema;
}

export interface ZodSchema {
  type: "object" | "string" | "number" | "boolean" | "array" | "union" | "unknown";
  properties?: Record<string, ZodSchema>;
  required?: string[];
  items?: ZodSchema;
  constraints?: FieldConstraints;
}

export interface ExampleRequest {
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  params?: Record<string, unknown>;
}

export interface ConfidenceScore {
  total: number;
  sources: Array<{ factor: string; points: number }>;
}

export interface CrawlerOptions {
  rootDir: string;
  entryPoints?: string[];
  excludePatterns?: string[];
}

export interface RouteHandler {
  name: string;
  file: string;
  line: number;
  parameters: string[];
}

export interface ImportInfo {
  from: string;
  imported: string[];
  isDefault: boolean;
  resolvedPath?: string;
}
