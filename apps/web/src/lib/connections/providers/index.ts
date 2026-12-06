/**
 * C1 (D-conn1): every connector file, one import line each. A file registers its provider and tools when imported.
 * Add a connector: providers/<id>.ts + one line here.
 */
import "./demo";
import "./outlook";
import "./onedrive";
import "./microsoft-contacts";
import "./teams";
// C4 (D-conn4): custom MCP servers are not a registered provider: their tools come from each connection row.
import "../mcp";
import "./gmail";
import "./google-drive";
import "./google-calendar";
import "./google-contacts";
import "./zoho-books";
import "./zoho-crm";
