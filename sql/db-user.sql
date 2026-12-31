CREATE ROLE mcp_app LOGIN PASSWORD 'CHANGE_ME';
GRANT USAGE ON SCHEMA public TO mcp_app;

-- Business data is read-only for MCP by default.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO mcp_app;

-- Add create/update grants for the entities this MCP server manages.
GRANT INSERT ON TABLE customers, suppliers, territories, us_states, employees,
  categories, products, orders, order_details TO mcp_app;

GRANT UPDATE ON TABLE customers, suppliers, territories, us_states, employees,
  categories, products, order_details TO mcp_app;

-- Knowledge table can be indexed only by the dedicated owner or index script.
GRANT SELECT ON TABLE knowledge_chunks TO mcp_app;

GRANT EXECUTE ON FUNCTION check_login(text, text) TO mcp_app;
