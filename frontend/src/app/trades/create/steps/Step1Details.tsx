"use client";
import { useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { formatNaira, formatNumber } from "@/lib/i18n";
import { MAX_TRADE_SELLERS } from "@/lib/domain-schemas/trade";
import { useTrade, type CoSeller } from "../TradeContext";
import { sellerSplitError, totalSharePercent } from "../sellers";
import { validateStep1 } from "../validation";

const COMMODITIES = ["Maize", "Rice", "Sorghum", "Millet", "Cassava", "Yam", "Groundnut", "Soybean"];
const UNITS = ["kg", "tonnes", "bags (50kg)", "bags (100kg)"];

export default function Step1Details() {
  const { data, update, setStep } = useTrade();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const qty = parseFloat(data.quantity);
  const price = parseFloat(data.pricePerUnit);
  const totalValue = !isNaN(qty) && !isNaN(price) ? qty * price : NaN;

  const totalDisplay = isNaN(totalValue)
    ? "—"
    : data.currency === "NGN"
      ? formatNaira(totalValue)
      : `${formatNumber(totalValue, { maximumFractionDigits: 2 })} USDC`;

  const isQtyValid = data.quantity !== "" && !isNaN(qty) && qty > 0;
  const isPriceValid = data.pricePerUnit !== "" && !isNaN(price) && price > 0;
  const isAddressValid =
    data.sellerAddress !== "" &&
    StrKey.isValidEd25519PublicKey(data.sellerAddress.trim());

  const coSellers = data.coSellers ?? [];
  const splitError = sellerSplitError(data);

  const valid =
    data.commodity !== "" && isQtyValid && isPriceValid && isAddressValid && !splitError;

  const addCoSeller = () => {
    // Start from an even split between two sellers; later ones are typed in.
    if (coSellers.length === 0) {
      update({ sellerShare: "50", coSellers: [{ address: "", sharePercent: "50" }] });
      return;
    }
    update({ coSellers: [...coSellers, { address: "", sharePercent: "" }] });
  };

  const updateCoSeller = (index: number, patch: Partial<CoSeller>) =>
    update({
      coSellers: coSellers.map((seller, i) => (i === index ? { ...seller, ...patch } : seller)),
    });

  const removeCoSeller = (index: number) =>
    update({ coSellers: coSellers.filter((_, i) => i !== index) });

  const handleBlur = (field: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const errs = validateStep1(data as unknown as Record<string, unknown>);
    setErrors((prev) => ({
      ...prev,
      [field]: errs[field] || "",
    }));
  };

  const handleContinue = () => {
    const allTouched: Record<string, boolean> = {};
    for (const key of ["commodity", "quantity", "unit", "pricePerUnit", "currency", "sellerAddress"]) {
      allTouched[key] = true;
    }
    setTouched(allTouched);
    const errs = validateStep1(data as unknown as Record<string, unknown>);
    setErrors(errs);
    if (Object.keys(errs).length === 0 && !splitError) {
      setStep(2);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <label htmlFor="commodity" className="text-sm text-text-secondary">Commodity</label>
        <select
          id="commodity"
          value={data.commodity}
          onChange={(e) => { update({ commodity: e.target.value }); setErrors((prev) => ({ ...prev, commodity: "" })); }}
          onBlur={() => handleBlur("commodity")}
          className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
        >
          <option value="">Select commodity</option>
          {COMMODITIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        {errors.commodity && touched.commodity && <p role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">{errors.commodity}</p>}
      </div>

      <div className="flex gap-4">
        <div className="flex flex-col gap-1 flex-1">
          <label htmlFor="quantity" className="text-sm text-text-secondary">Quantity</label>
          <input
            id="quantity"
            type="number"
            min="0"
            placeholder="e.g. 500"
            value={data.quantity}
            onChange={(e) => { update({ quantity: e.target.value }); setErrors((prev) => ({ ...prev, quantity: "" })); }}
            onBlur={() => handleBlur("quantity")}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
          />
          {errors.quantity && touched.quantity && <p role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">{errors.quantity}</p>}
        </div>
        <div className="flex flex-col gap-1 w-36">
          <label htmlFor="unit" className="text-sm text-text-secondary">Unit</label>
          <select
            id="unit"
            value={data.unit}
            onChange={(e) => update({ unit: e.target.value })}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex gap-4">
        <div className="flex flex-col gap-1 flex-1">
          <label htmlFor="price-per-unit" className="text-sm text-text-secondary">Price per unit (NGN)</label>
          <input
            id="price-per-unit"
            type="number"
            min="0"
            placeholder="e.g. 450"
            value={data.pricePerUnit}
            onChange={(e) => { update({ pricePerUnit: e.target.value }); setErrors((prev) => ({ ...prev, pricePerUnit: "" })); }}
            onBlur={() => handleBlur("pricePerUnit")}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
          />
          {errors.pricePerUnit && touched.pricePerUnit && <p role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">{errors.pricePerUnit}</p>}
        </div>
        <div className="flex flex-col gap-1 w-28">
          <label htmlFor="currency" className="text-sm text-text-secondary">Currency</label>
          <select
            id="currency"
            value={data.currency}
            onChange={(e) => update({ currency: e.target.value })}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
          >
            <option value="NGN">NGN</option>
            <option value="cNGN">USDC</option>
          </select>
        </div>
      </div>

      {/* Total preview */}
      <div className="flex items-center justify-between rounded-lg bg-bg-elevated px-4 py-3 border border-border-default">
        <span className="text-sm text-text-secondary">Estimated Total</span>
        <span className="text-gold font-semibold">{totalDisplay}</span>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="seller-address" className="text-sm text-text-secondary">Seller Stellar Address</label>
        <input
          id="seller-address"
          type="text"
          placeholder="G..."
          value={data.sellerAddress}
          onChange={(e) => { update({ sellerAddress: e.target.value.trim() }); setErrors((prev) => ({ ...prev, sellerAddress: "" })); }}
          onBlur={() => handleBlur("sellerAddress")}
          className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary font-mono text-sm focus:outline-none focus:border-border-focus"
        />
        {errors.sellerAddress && touched.sellerAddress && <p role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">{errors.sellerAddress}</p>}
      </div>

      {/* Co-sellers sharing the proceeds */}
      {coSellers.length > 0 && (
        <div className="flex flex-col gap-4 rounded-lg border border-border-default px-4 py-4">
          <p className="text-xs text-text-muted">
            The payout is split by share. The first seller handles the manifest and any dispute
            for the group.
          </p>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="seller-share" className="text-sm text-text-secondary">
              Seller 1 share (%)
            </label>
            <input
              id="seller-share"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={data.sellerShare ?? ""}
              onChange={(e) => update({ sellerShare: e.target.value })}
              className="w-28 bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
            />
          </div>

          {coSellers.map((seller, index) => {
            const number = index + 2;
            return (
              <div key={index} className="flex flex-col gap-2 border-t border-border-default pt-4">
                <div className="flex items-center justify-between">
                  <label htmlFor={`co-seller-${index}`} className="text-sm text-text-secondary">
                    Seller {number} address
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove seller ${number}`}
                    onClick={() => removeCoSeller(index)}
                    className="text-xs text-status-danger hover:underline"
                  >
                    Remove
                  </button>
                </div>
                <div className="flex gap-3">
                  <input
                    id={`co-seller-${index}`}
                    type="text"
                    placeholder="Stellar address"
                    value={seller.address}
                    onChange={(e) => updateCoSeller(index, { address: e.target.value.trim() })}
                    className="min-w-0 flex-1 bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary font-mono text-sm focus:outline-none focus:border-border-focus"
                  />
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    aria-label={`Seller ${number} share (%)`}
                    placeholder="%"
                    value={seller.sharePercent}
                    onChange={(e) => updateCoSeller(index, { sharePercent: e.target.value })}
                    className="w-28 bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus:outline-none focus:border-border-focus"
                  />
                </div>
              </div>
            );
          })}

          <div className="flex items-center justify-between border-t border-border-default pt-4 text-sm">
            <span className="text-text-secondary">Total share</span>
            <span className={splitError ? "text-status-warning" : "text-emerald"}>
              {totalSharePercent(data)}%
            </span>
          </div>
          {splitError && (
            <p aria-live="polite" className="text-status-danger text-xs">{splitError}</p>
          )}
        </div>
      )}

      {coSellers.length < MAX_TRADE_SELLERS - 1 && (
        <button
          type="button"
          onClick={addCoSeller}
          className="self-start text-sm font-medium text-gold hover:text-gold-hover transition-colors"
        >
          + Add another seller
        </button>
      )}

      <button
        disabled={!valid}
        onClick={handleContinue}
        className="mt-2 h-12 rounded-full bg-gradient-gold-cta text-text-inverse font-semibold transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Continue to Negotiation
      </button>
    </div>
  );
}
