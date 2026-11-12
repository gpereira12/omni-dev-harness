import fs from "fs";
import path from "path";

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
  handler: (args: any) => Promise<{ content: Array<{ type: "text"; text: string }> }>;
}

export const devTools: MCPToolDefinition[] = [
  {
    name: "dev_get_architecture_context",
    description: "Retorna o contexto real de arquitetura, estado ativo da sprint (.planning/STATE.md) e decisões travadas (ADRs).",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Tópico de interesse opcional (ex: auth, database, frontend, api)" }
      }
    },
    handler: async (args) => {
      const topic = (args.topic || "").toLowerCase();
      const outputParts: string[] = [];

      // 1. Lê STATE.md se existir
      const statePath = path.resolve(process.cwd(), ".planning/STATE.md");
      if (fs.existsSync(statePath)) {
        const stateContent = fs.readFileSync(statePath, "utf8");
        outputParts.push("📌 [GSD STATE ATIVO]:\n" + stateContent.substring(0, 1500));
      }

      // 2. Lê ADRs relevantes em .planning/decisions/
      const decisionsDir = path.resolve(process.cwd(), ".planning/decisions");
      if (fs.existsSync(decisionsDir)) {
        const adrFiles = fs.readdirSync(decisionsDir).filter((f) => f.endsWith(".md"));
        const matchedAdrs: string[] = [];

        for (const adr of adrFiles) {
          const content = fs.readFileSync(path.join(decisionsDir, adr), "utf8");
          if (!topic || content.toLowerCase().includes(topic)) {
            matchedAdrs.push(`📄 ${adr}:\n` + content.substring(0, 800) + (content.length > 800 ? "\n..." : ""));
          }
        }

        if (matchedAdrs.length > 0) {
          outputParts.push("🏛️ [DECISÕES TRAVADAS (ADRs)]:\n" + matchedAdrs.join("\n\n"));
        }
      }

      // 3. Lê AGENTS.md se existir
      const agentsPath = path.resolve(process.cwd(), "AGENTS.md");
      if (fs.existsSync(agentsPath) && (!topic || topic.includes("gov") || topic.includes("invariante"))) {
        const agentsContent = fs.readFileSync(agentsPath, "utf8");
        outputParts.push("📋 [INVARIANTES DO AGENTS.MD]:\n" + agentsContent.substring(0, 1000));
      }

      if (outputParts.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `ℹ️ Nenhum registro de arquitetura encontrado para o tópico '${topic || "geral"}'. Estruture suas decisões em .planning/decisions/ ou .planning/STATE.md.`
            }
          ]
        };
      }

      return {
        content: [
          {
            type: "text",
            text: outputParts.join("\n\n" + "─".repeat(50) + "\n\n")
          }
        ]
      };
    }
  },
  {
    name: "dev_get_table_schema",
    description: "Localiza e extrai o schema e colunas reais de uma tabela pesquisando em Prisma, Drizzle, migrations e definições SQL reais do projeto.",
    inputSchema: {
      type: "object",
      properties: {
        tableName: { type: "string", description: "Nome da tabela (ex: users, orders, tenants)" }
      },
      required: ["tableName"]
    },
    handler: async (args) => {
      const table = (args.tableName || "").toLowerCase();
      if (!table) {
        return { content: [{ type: "text", text: "Erro: Forneça o nome da tabela." }] };
      }

      const searchDirs = ["prisma", "src/db", "src/database", "src/entities", "drizzle", "migrations", "db"];
      const matches: string[] = [];

      for (const dirName of searchDirs) {
        const fullDir = path.resolve(process.cwd(), dirName);
        if (!fs.existsSync(fullDir)) continue;

        const scanRecursive = (dir: string) => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            const entryPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              scanRecursive(entryPath);
            } else if (entry.name.match(/\.(prisma|sql|ts|js)$/)) {
              const fileContent = fs.readFileSync(entryPath, "utf8");
              if (fileContent.toLowerCase().includes(table)) {
                // Extrai bloco que contém o nome da tabela
                const lines = fileContent.split("\n");
                for (let i = 0; i < lines.length; i++) {
                  if (lines[i].toLowerCase().includes(table)) {
                    const start = Math.max(0, i - 2);
                    const end = Math.min(lines.length - 1, i + 25);
                    matches.push(`📁 ${path.relative(process.cwd(), entryPath)}#L${i + 1}:\n` + lines.slice(start, end + 1).join("\n"));
                    break;
                  }
                }
              }
            }
          }
        };

        scanRecursive(fullDir);
        if (matches.length >= 3) break;
      }

      if (matches.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `⚠️ [SCHEMA NÃO ENCONTRADO] A tabela '${args.tableName}' não foi localizada em nenhum arquivo de schema real (varredura em prisma/, src/db/, drizzle/, migrations/). Verifique o nome da entidade ou crie a migration correspondente.`
            }
          ]
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `📊 [SCHEMA REAL LOCALIZADO • ${matches.length} definição(ões)]:\n\n${matches.join("\n\n" + "─".repeat(40) + "\n\n")}`
          }
        ]
      };
    }
  }
];
