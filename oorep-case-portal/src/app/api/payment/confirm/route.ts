import { NextResponse } from "next/server";
import { updateCase, getCaseById } from "@/lib/db";
import { assertStripe, stripe, PRICE_CENTS } from "@/lib/stripe";
import { isPaymentIntentForCase } from "@/lib/security";

export async function POST(request: Request) {
  try {
    assertStripe();
    const body = await request.json();
    const { payment_intent_id, case_id } = body;

    if (typeof payment_intent_id !== "string" || typeof case_id !== "string" || !payment_intent_id || !case_id) {
      return NextResponse.json({ ok: false, error: "Missing fields" }, { status: 400 });
    }

    const doc = getCaseById(case_id);
    if (!doc) return NextResponse.json({ ok: false, error: "Case not found" }, { status: 404 });

    const intent = await stripe!.paymentIntents.retrieve(payment_intent_id);
    if (!isPaymentIntentForCase(intent, doc, PRICE_CENTS)) {
      return NextResponse.json({ ok: false, error: "Payment does not match this case" }, { status: 400 });
    }

    updateCase(case_id, { status: "paid", paid_at: new Date().toISOString() });
    return NextResponse.json({ ok: true, status: "paid" });
  } catch (err) {
    console.error("[POST /api/payment/confirm]", err);
    return NextResponse.json({ ok: false, error: "Payment confirmation failed" }, { status: 500 });
  }
}
