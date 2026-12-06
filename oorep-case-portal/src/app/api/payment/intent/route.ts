import { NextResponse } from "next/server";
import { assertStripe, stripe, PRICE_CENTS } from "@/lib/stripe";
import { getCaseByCode, updateCase } from "@/lib/db";

export async function POST(request: Request) {
  try {
    assertStripe();
    const body = await request.json();
    const { case_code } = body;

    if (typeof case_code !== "string" || !case_code || case_code.length > 64) {
      return NextResponse.json({ ok: false, error: "Valid case code required" }, { status: 400 });
    }
    const caseDoc = getCaseByCode(case_code);
    if (!caseDoc) return NextResponse.json({ ok: false, error: "Case not found" }, { status: 404 });

    const intent = await stripe!.paymentIntents.create({
      amount: PRICE_CENTS,
      currency: "usd",
      metadata: { case_code: caseDoc.case_code, case_id: caseDoc.id },
      receipt_email: caseDoc.practitioner_email,
    });

    updateCase(caseDoc.id, { stripe_payment_intent_id: intent.id });
    return NextResponse.json({ ok: true, client_secret: intent.client_secret });
  } catch (err) {
    console.error("[POST /api/payment/intent]", err);
    return NextResponse.json({ ok: false, error: "Payment initialization failed" }, { status: 500 });
  }
}
