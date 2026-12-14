"use client";

import { cartonFromPiece } from "@bsd/domain";
import { formatRate, t } from "@bsd/i18n";
import { useId, useState } from "react";
import { Button } from "@/components/button";
import { Field, inputClass } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { describeError } from "@/data/ports/service-error";
import { useChangeBatchRate } from "@/data/queries";
import { batchName } from "@/features/daily/daily-kit";

const PRICE = /^\d+(\.\d{1,6})?$/;
const FIELDS = ["costPrice", "salePrice"] as const;

/**
 * D152: Super Admin's রেট এডিট on one batch of গুদামের মজুদ. Saving archives the batch and opens
 * the next one at the new per-piece rate from today; its remaining stock and due move there.
 */
export function BatchRateButton({
  companyId,
  batch,
  piecesPerCarton,
}: {
  companyId: string;
  batch: { key: string; seq: number; costPrice: string | null; salePrice: string };
  piecesPerCarton: string;
}) {
  const [open, setOpen] = useState(false);
  const [cost, setCost] = useState("");
  const [sale, setSale] = useState("");
  const [error, setError] = useState<ReturnType<typeof describeError> | null>(null);
  const change = useChangeBatchRate(companyId);
  const costId = useId();
  const saleId = useId();

  const start = () => {
    setCost(batch.costPrice ?? "");
    setSale(batch.salePrice);
    setError(null);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    change.reset();
  };
  const costValid = PRICE.test(cost.trim());
  const saleValid = PRICE.test(sale.trim());
  const cartonHint = (value: string) =>
    PRICE.test(value.trim()) && piecesPerCarton !== "1"
      ? `${t("godown.price.carton")}: ${formatRate(cartonFromPiece(value.trim(), piecesPerCarton))}`
      : undefined;

  const submit = () => {
    if (!costValid || !saleValid) return;
    setError(null);
    change.mutate(
      { batchId: batch.key, body: { costPrice: cost.trim(), salePrice: sale.trim() } },
      {
        onSuccess: () => setOpen(false),
        onError: (e) => setError(describeError(e, FIELDS)),
      },
    );
  };

  return (
    <>
      <Button className="mt-1 print:hidden" onClick={start}>
        {t("batch.rate.edit")}
      </Button>
      <FormDialog
        open={open}
        title={`${t("batch.rate.title")}: ${batchName(batch)}`}
        error={error?.form}
        pending={change.isPending}
        submitLabel={t("batch.rate.save")}
        submitDisabled={!costValid || !saleValid}
        onSubmit={submit}
        onClose={close}
      >
        <p className="text-sm text-text-muted">{t("batch.rate.hint")}</p>
        <p className="text-sm">
          {t("batch.rate.current")}: {t("batch.costShort")}{" "}
          {batch.costPrice === null ? "—" : formatRate(batch.costPrice)} · {t("batch.saleShort")}{" "}
          {formatRate(batch.salePrice)}
        </p>
        <Field
          id={costId}
          label={t("batch.rate.cost")}
          error={error?.fields.costPrice}
          hint={cartonHint(cost)}
        >
          <input
            id={costId}
            inputMode="decimal"
            autoComplete="off"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            aria-invalid={cost !== "" && !costValid}
            className={inputClass}
          />
        </Field>
        <Field
          id={saleId}
          label={t("batch.rate.sale")}
          error={error?.fields.salePrice}
          hint={cartonHint(sale)}
        >
          <input
            id={saleId}
            inputMode="decimal"
            autoComplete="off"
            value={sale}
            onChange={(e) => setSale(e.target.value)}
            aria-invalid={sale !== "" && !saleValid}
            className={inputClass}
          />
        </Field>
      </FormDialog>
    </>
  );
}
