import { z } from "zod";
import {
  type PermissionScope,
  type PlatformCapabilities,
  type ToolDefinition as PublicToolDefinition,
  type ToolRisk
} from "@zaru/shared";

export interface ToolExecutionContext {
  capabilities: PlatformCapabilities;
  requestPermission(scope: PermissionScope, reason: string): Promise<boolean>;
  log(summary: string, metadata?: Record<string, unknown>): void;
}

export interface ToolExecutionResult<TOutput> {
  output: TOutput;
  summary: string;
}

export interface ToolDefinition<TInput, TOutput> extends PublicToolDefinition {
  risk: ToolRisk;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  execute(input: TInput, context: ToolExecutionContext): Promise<ToolExecutionResult<TOutput>>;
}

export function toPublicTool(definition: ToolDefinition<unknown, unknown>): PublicToolDefinition {
  return {
    name: definition.name,
    version: definition.version,
    description: definition.description,
    risk: definition.risk,
    requiredCapabilities: definition.requiredCapabilities
  };
}

const dateTimeOutputSchema = z.object({
  iso: z.string(),
  locale: z.string(),
  timezone: z.string()
});

export const systemGetDateTimeTool: ToolDefinition<
  Record<string, never>,
  z.infer<typeof dateTimeOutputSchema>
> = {
  name: "system.getDateTime",
  version: "1.0.0",
  description: "Return the current local date and time without calling an AI provider.",
  risk: "safe",
  inputSchema: z.object({}).strict(),
  outputSchema: dateTimeOutputSchema,
  async execute() {
    const now = new Date();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return {
      output: {
        iso: now.toISOString(),
        locale: now.toLocaleString(),
        timezone
      },
      summary: `Local time is ${now.toLocaleString()}`
    };
  }
};

const capabilitiesOutputSchema = z.object({
  isMacOS: z.boolean(),
  supportsAccessibilityAutomation: z.boolean(),
  supportsScreenCapture: z.boolean(),
  supportsNativeKeychain: z.boolean()
});

export const systemGetCapabilitiesTool: ToolDefinition<
  Record<string, never>,
  z.infer<typeof capabilitiesOutputSchema>
> = {
  name: "system.getCapabilities",
  version: "1.0.0",
  description: "Return platform capability checks.",
  risk: "safe",
  inputSchema: z.object({}).strict(),
  outputSchema: capabilitiesOutputSchema,
  async execute(_input, context) {
    return {
      output: context.capabilities,
      summary: "Platform capabilities checked locally."
    };
  }
};

export const memorySuggestSaveTool: ToolDefinition<
  { title: string; reason: string },
  { requestCreated: boolean; title: string }
> = {
  name: "memory.suggestSave",
  version: "1.0.0",
  description: "Create a permission-gated memory save suggestion.",
  risk: "confirm",
  inputSchema: z.object({
    title: z.string().min(1),
    reason: z.string().min(1)
  }),
  outputSchema: z.object({
    requestCreated: z.boolean(),
    title: z.string()
  }),
  async execute(input, context) {
    const allowed = await context.requestPermission("memory.write", input.reason);
    return {
      output: { requestCreated: allowed, title: input.title },
      summary: allowed ? `Memory save approved for ${input.title}.` : "Memory save was denied."
    };
  }
};

export const builtinTools = [
  systemGetDateTimeTool,
  systemGetCapabilitiesTool,
  memorySuggestSaveTool
] satisfies ToolDefinition<unknown, unknown>[];

export function validateToolInput<TInput, TOutput>(
  definition: ToolDefinition<TInput, TOutput>,
  input: unknown
): TInput {
  return definition.inputSchema.parse(input);
}
