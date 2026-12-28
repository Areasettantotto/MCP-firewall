import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ListToolsResultSchema, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { requireSafe, checkTools, reply, textOf, checkList, checkBytes } from "../../packages/proxy/src/adapters/filesystem-contract.js";
export * from "../../packages/proxy/src/adapters/filesystem-contract.js";

// No public endpoint, Roots, dynamic tool dispatch or client-provided path.
export async function verifyMcp(transport, files) {
  const client = new Client({ name: "firewall-rc41-check", version: "0.4.1" }, { capabilities: {} });
  const options = { timeout: 10000 };
  let changed = false;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed = true; });
  try {
    await client.connect(transport, options);
    const catalog = await client.request({ method: "tools/list" }, ListToolsResultSchema, options);
    checkTools(catalog);
    async function read(name, path) {
      requireSafe(!changed, "Catalogo cambiato");
      const data = await client.request({ method: "tools/call", params: { name, arguments: { path } } },
        reply, options);
      requireSafe(!changed, "Catalogo cambiato");
      return textOf(data);
    }
    checkList(await read("list_directory", "/data"), files);
    for (const file of files) {
      requireSafe(/^doc-[0-9]{1,2}[.]txt$/.test(file.name), "Nome interno non valido");
      checkBytes(await read("read_text_file", "/data/" + file.name), file);
    }
    return catalog.tools.length;
  } finally {
    await client.close();
  }
}
