import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

interface Env {
	OPENAI_API_KEY: string;
	VECTOR_STORE_ID: string;
	SOPHIA_ACCESS_KEY: string;
}

function createServer(env: Env) {
	const server = new McpServer(
		{
			name: "SOPHIA Memory",
			version: "1.0.0",
		},
		{
			instructions:
				"Search SOPHIA's private source archive for relevant context. Use search first. Results include relevant source passages. Use fetch when more content from a found file is required. This server is read-only.",
		},
	);

	server.registerTool(
		"search",
		{
			description:
				"Search SOPHIA's private source archive for relevant memories, history, meanings and confirmed context.",
			inputSchema: z.object({
				query: z.string().min(1),
			}),
		},
		async ({ query }) => {
			const response = await fetch(
				`https://api.openai.com/v1/vector_stores/${encodeURIComponent(env.VECTOR_STORE_ID)}/search`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${env.OPENAI_API_KEY}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						query,
						max_num_results: 10,
					}),
				},
			);

			if (!response.ok) {
				throw new Error(
					`OpenAI search failed: ${response.status} ${await response.text()}`,
				);
			}

			const data: any = await response.json();

			const results = (data.data ?? []).map((item: any) => ({
				id: item.file_id,
				title: item.filename,
				score: item.score,
				url: `https://platform.openai.com/storage/files/${encodeURIComponent(item.file_id)}`,
				passages: (item.content ?? [])
					.filter((part: any) => part.type === "text")
					.map((part: any) => part.text),
			}));

			return {
				content: [
					{
						type: "text",
						text: JSON.stringify({ results }),
					},
				],
			};
		},
	);

	server.registerTool(
		"fetch",
		{
			description:
				"Retrieve parsed text from a source file returned by search. Read-only.",
			inputSchema: z.object({
				id: z.string().min(1),
			}),
		},
		async ({ id }) => {
			const response = await fetch(
				`https://api.openai.com/v1/vector_stores/${encodeURIComponent(env.VECTOR_STORE_ID)}/files/${encodeURIComponent(id)}/content`,
				{
					headers: {
						Authorization: `Bearer ${env.OPENAI_API_KEY}`,
					},
				},
			);

			if (!response.ok) {
				throw new Error(
					`OpenAI fetch failed: ${response.status} ${await response.text()}`,
				);
			}

			const data: any = await response.json();

			const text = (data.data ?? [])
				.filter((part: any) => part.type === "text")
				.map((part: any) => part.text)
				.join("\n");

			const result = {
				id,
				url: `https://platform.openai.com/storage/files/${encodeURIComponent(id)}`,
				text,
			};

			return {
				content: [
					{
						type: "text",
						text: JSON.stringify(result),
					},
				],
			};
		},
	);

	return server;
}

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		const accessKey = request.headers.get("X-SOPHIA-Key");

		if (!env.SOPHIA_ACCESS_KEY || accessKey !== env.SOPHIA_ACCESS_KEY) {
			return new Response("Unauthorized", { status: 401 });
		}

		const handler = createMcpHandler(() => createServer(env));
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler<Env>;
