-- D152: a batch rate change archives the old batch and opens a new one that takes over its
-- remaining stock and due. Additive only: existing batches stay as they are (not archived).
ALTER TABLE "product_batch" ADD COLUMN "replaces_batch_id" TEXT;
ALTER TABLE "product_batch" ADD COLUMN "effective_from" DATE;
ALTER TABLE "product_batch" ADD COLUMN "archived_on" DATE;
ALTER TABLE "product_batch" ADD COLUMN "archived_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "product_batch_replaces_batch_id_key" ON "product_batch"("replaces_batch_id");

ALTER TABLE "product_batch" ADD CONSTRAINT "product_batch_replaces_batch_id_fkey"
  FOREIGN KEY ("replaces_batch_id") REFERENCES "product_batch"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- A rate change batch is its own source.
ALTER TABLE "product_batch" DROP CONSTRAINT "product_batch_source";
ALTER TABLE "product_batch" ADD CONSTRAINT "product_batch_source"
  CHECK ("source" IN ('order', 'opening', 'rateChange'));
-- Only a rate change batch replaces another, and it says from which day.
ALTER TABLE "product_batch" ADD CONSTRAINT "product_batch_rate_change"
  CHECK (("source" = 'rateChange') = ("replaces_batch_id" IS NOT NULL AND "effective_from" IS NOT NULL));
ALTER TABLE "product_batch" ADD CONSTRAINT "product_batch_archived"
  CHECK (("archived_on" IS NULL) = ("archived_at" IS NULL));
