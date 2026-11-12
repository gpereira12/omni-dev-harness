import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { MCPToolDefinition } from "./dev-tools.js";

/**
 * Ferramentas de Auditoria e Telemetria Real do Google Cloud Platform (GCP)
 * Executam comandos via CLI gcloud quando disponível ou informam transparentemente
 * a ausência de credenciais/ferramenta, sem mocks enganosos.
 */

function isGcloudAvailable(): boolean {
  try {
    execSync("which gcloud", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export const gcpTools: MCPToolDefinition[] = [
  {
    name: "gcp_get_cloud_run_logs",
    description: "Consulta e filtra logs reais de execução do Google Cloud Run via CLI gcloud.",
    inputSchema: {
      type: "object",
      properties: {
        serviceName: { type: "string", description: "Nome do serviço no Cloud Run" },
        severity: { type: "string", enum: ["DEFAULT", "INFO", "WARNING", "ERROR"], description: "Gravidade mínima dos logs" },
        limit: { type: "number", description: "Quantidade máxima de linhas (default: 20)" }
      },
      required: ["serviceName"]
    },
    handler: async (args) => {
      if (!isGcloudAvailable()) {
        return {
          content: [
            {
              type: "text",
              text: "⚠️ [GCP NÃO CONFIGURADO] A CLI 'gcloud' não foi detectada no PATH do ambiente local. Para habilitar leitura de logs reais em tempo real, instale o Google Cloud SDK e autentique-se via 'gcloud auth login'."
            }
          ]
        };
      }

      const service = args.serviceName;
      const severity = args.severity || "ERROR";
      const limit = args.limit || 20;

      try {
        const cmd = `gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=${service} AND severity>=${severity}" --limit=${limit} --format="value(timestamp,severity,textPayload)"`;
        const output = execSync(cmd, { encoding: "utf8", timeout: 10000 });

        if (!output.trim()) {
          return {
            content: [
              {
                type: "text",
                text: `✅ [GCP LOGS REAIS] Nenhum log com severidade >= ${severity} encontrado para o serviço '${service}' nas últimas consultas.`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: "text",
              text: `📋 [GCP LOGS REAIS • Serviço '${service}']:\n\n${output.trim()}`
            }
          ]
        };
      } catch (err: any) {
        return {
          content: [
            {
              type: "text",
              text: `❌ [ERRO GCP CLOUD LOGGING] Falha ao consultar logs reais via gcloud: ${err.message || String(err)}. Verifique se o projeto ativo no gcloud está correto ('gcloud config get-value project').`
            }
          ]
        };
      }
    }
  },
  {
    name: "gcp_get_error_groups",
    description: "Consulta grupos reais de exceções no Google Cloud Error Reporting via gcloud.",
    inputSchema: {
      type: "object",
      properties: {
        serviceName: { type: "string", description: "Nome do serviço" }
      }
    },
    handler: async (args) => {
      if (!isGcloudAvailable()) {
        return {
          content: [
            {
              type: "text",
              text: "⚠️ [GCP NÃO CONFIGURADO] A CLI 'gcloud' não está instalada ou autenticada no ambiente. Instale o Google Cloud SDK para consultar o Error Reporting em tempo real."
            }
          ]
        };
      }

      const service = args.serviceName;
      try {
        const filter = service ? ` AND resource.labels.service_name=${service}` : "";
        const cmd = `gcloud logging read "resource.type=cloud_run_revision${filter} AND jsonPayload.@type:error" --limit=10 --format="json"`;
        const output = execSync(cmd, { encoding: "utf8", timeout: 10000 });

        return {
          content: [
            {
              type: "text",
              text: output.trim() ? `🚨 [ERROR REPORTING REAL]:\n${output.trim()}` : "✅ [ERROR REPORTING REAL] Nenhum grupo de erro crítico detectado recentemente."
            }
          ]
        };
      } catch (err: any) {
        return {
          content: [
            {
              type: "text",
              text: `❌ [ERRO GCP ERROR REPORTING] Falha na consulta: ${err.message || String(err)}`
            }
          ]
        };
      }
    }
  },
  {
    name: "gcp_verify_secret_compliance",
    description: "Compara variáveis reais do .env.example local com segredos registrados no Google Secret Manager.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "ID do projeto GCP opcional" }
      }
    },
    handler: async (args) => {
      const envExamplePath = path.resolve(process.cwd(), ".env.example");
      if (!fs.existsSync(envExamplePath)) {
        return {
          content: [
            {
              type: "text",
              text: "ℹ️ Arquivo .env.example não encontrado na raiz do workspace para auditoria."
            }
          ]
        };
      }

      if (!isGcloudAvailable()) {
        return {
          content: [
            {
              type: "text",
              text: "⚠️ [GCP NÃO CONFIGURADO] A CLI 'gcloud' não está disponível. Não foi possível auditar os segredos no Google Secret Manager de forma remota."
            }
          ]
        };
      }

      try {
        const projectFlag = args.projectId ? `--project=${args.projectId}` : "";
        const secretsRaw = execSync(`gcloud secrets list ${projectFlag} --format="value(name)"`, { encoding: "utf8", timeout: 10000 });
        const existingSecrets = new Set(secretsRaw.split("\n").map((s) => s.trim().toLowerCase()).filter(Boolean));

        const envContent = fs.readFileSync(envExamplePath, "utf8");
        const envKeys = envContent
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#"))
          .map((l) => l.split("=")[0].trim().toLowerCase());

        const missing = envKeys.filter((k) => !existingSecrets.has(k) && !existingSecrets.has(k.replace(/_/g, "-")));

        if (missing.length > 0) {
          return {
            content: [
              {
                type: "text",
                text: `⚠️ [SECRET AUDIT] Foram encontradas variáveis no .env.example sem segredo correspondente no Secret Manager:\n${missing.map((k) => `   - ${k.toUpperCase()}`).join("\n")}`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: "text",
              text: `✅ [SECRET AUDIT] Todas as ${envKeys.length} chaves do .env.example possuem correspondência no Google Secret Manager.`
            }
          ]
        };
      } catch (err: any) {
        return {
          content: [
            {
              type: "text",
              text: `❌ [ERRO SECRET MANAGER] Falha ao listar segredos: ${err.message || String(err)}`
            }
          ]
        };
      }
    }
  }
];
