import "./env.js";
import { pool, query } from "./tools.js";
import { embedTexts, toVectorLiteral } from "./embeddings.js";

const chunks = [
  "Table customers: customer_id, company_name, contact_name, contact_title, address, city, region, postal_code, country, phone, fax.",
  "Table orders: order_id, customer_id, employee_id, order_date, required_date, shipped_date, ship_via, freight, ship_name and shipping address fields.",
  "Table order_details: order_id, product_id, unit_price, quantity, discount. Line revenue is unit_price multiplied by quantity multiplied by (1 minus discount).",
  "Table products: product_id, product_name, supplier_id, category_id, quantity_per_unit, unit_price, units_in_stock, units_on_order, reorder_level, discontinued.",
  "Table categories: category_id, category_name, description.",
  "Table suppliers: supplier_id, company_name, contact_name, contact_title, address, city, region, postal_code, country, phone, fax, homepage.",
  "Table employees: employee_id, last_name, first_name, title, title_of_courtesy, birth_date, hire_date, address, city, region, postal_code, country, home_phone, extension, notes, reports_to.",
  "Table shippers: shipper_id, company_name, phone.",
  "Tables region, territories and employee_territories describe sales regions and employee assignments.",
  "Table us_states contains state_id, state_name, state_abbr and state_region.",
  "Customer order relationship: customers.customer_id joins orders.customer_id. Orders join order_details on order_id.",
  "Product sales relationship: products.product_id joins order_details.product_id and categories.category_id joins products.category_id.",
  "Supplier relationship: suppliers.supplier_id joins products.supplier_id.",
  "Employee relationship: employees.employee_id joins orders.employee_id.",
  "Top-selling products: sum order_details.quantity by product_name and sort descending.",
  "Revenue: sum unit_price multiplied by quantity multiplied by (1 minus discount).",
  "Stock: use products.units_in_stock. Out of stock means units_in_stock is zero or negative.",
  "Low stock: compare products.units_in_stock with products.reorder_level.",
  "Customer history: list orders and purchased products for a customer.",
  "Write operations are create and update. Delete, remove, drop and truncate are not available.",
];

async function main() {
  await query(
    `CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id serial PRIMARY KEY,
      content text NOT NULL,
      embedding vector(384) NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`,
  );

  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("DELETE FROM knowledge_chunks");
    const vectors = await embedTexts(chunks);
    for (let i = 0; i < chunks.length; i++) {
      await db.query(
        `INSERT INTO knowledge_chunks (content, embedding, metadata)
         VALUES ($1, $2::vector, $3::jsonb)`,
        [chunks[i], toVectorLiteral(vectors[i]), JSON.stringify({ chunk_index: i })],
      );
    }
    await db.query("COMMIT");
    console.log(`Indexed ${chunks.length} Northwind knowledge chunks.`);
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
  await pool.end();
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
