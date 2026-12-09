# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Manual bank-transfer payments of a Project, through the TVS AWS REST API.

The "Validate Bank Transfer Payment" dialog used to call the AWS routes straight from the browser,
unauthenticated: one listed every bank transfer of the business account, the other recorded
payments and called a URL taken from the request (CHATBOT-1470). Both calls now run here, with the
user's session and permission check, signed like a Frappe webhook. The amounts sent to AWS come
from the bank data and the approved quotations read here, never from the browser.
"""

import json

import frappe
import requests
from frappe import _
from frappe.integrations.tvs_aws import (
	REQUEST_TIMEOUT_SECONDS,
	SIGNATURE_HEADER,
	get_signing_secret,
	sign_body,
)

RECONCILE_ROUTE = "manual-reconcile-payments"
CONFIRM_ROUTE = "manual-confirm-payment"
CONFIRM_METHODS = ("workshop", "loan car")
CLOSED_STATUSES = ("Invoice paid", "Completed", "Cancelled")
PAYMENT_FIELDS = ("id", "request_id", "amount", "payment_gateway", "created_at", "reference", "description")


def _rest_url() -> str:
	aws_url = (frappe.db.get_single_value("Rest Config", "aws_url") or "").strip()
	if not aws_url:
		frappe.throw(_("Rest Config has no AWS URL."))
	return aws_url if aws_url.endswith("/") else f"{aws_url}/"


def _post_rest_signed(route: str, payload: dict) -> requests.Response:
	"""POSTs payload as JSON to the AWS REST API route, signed. Network errors propagate."""
	aws_url = _rest_url()
	body = json.dumps(payload).encode("utf8")
	return requests.post(
		f"{aws_url}{route}",
		data=body,
		headers={"Content-Type": "application/json", SIGNATURE_HEADER: sign_body(get_signing_secret(aws_url), body)},
		timeout=REQUEST_TIMEOUT_SECONDS,
	)


def _reconcile(project: str) -> dict:
	response = _post_rest_signed(RECONCILE_ROUTE, {"name": project})
	if not response.ok:
		frappe.log_error(
			title="Manual payment reconciliation failed",
			message=f"{project}: HTTP {response.status_code} {response.text[:500]}",
		)
		frappe.throw(_("The bank payments could not be loaded (HTTP {0}).").format(response.status_code))
	return response.json()


def _check_project(project: str) -> None:
	frappe.has_permission("Project", "write", project, throw=True)
	if frappe.db.get_value("Project", project, "status") in CLOSED_STATUSES:
		frappe.throw(_("The project is already paid, completed, or cancelled."))


@frappe.whitelist(methods=["POST"])
def get_manual_payments(project: str) -> dict:
	"""Bank payments for the "Validate Bank Transfer Payment" dialog of a Project."""
	_check_project(project)
	return _reconcile(project)


@frappe.whitelist(methods=["POST"])
def confirm_manual_payment(
	project: str,
	confirm_method: str,
	payment_confirmation: str,
	payment_details: str | None = None,
	payment_ids: list | str | None = None,
) -> None:
	"""Records the chosen bank payments of a Project and marks its approved quotations as paid."""
	_check_project(project)
	if confirm_method not in CONFIRM_METHODS:
		frappe.throw(_("Invalid payment type: {0}").format(confirm_method))

	quotations = frappe.get_all(
		"Quotation", filters={"project_name": project, "status": "Approved"}, fields=["grand_total"]
	)
	if not quotations:
		frappe.throw(_("No approved quotations found for this project"))

	if isinstance(payment_ids, str):
		payment_ids = json.loads(payment_ids)
	wanted = list(dict.fromkeys(payment_ids or []))

	# Only payments the bank lists can be confirmed, with the amount the bank reports.
	data = _reconcile(project)
	known = {p["id"]: p for p in (data.get("response") or []) + (data.get("history") or []) if p.get("id")}
	unknown = [payment_id for payment_id in wanted if payment_id not in known]
	if unknown:
		frappe.throw(_("These payments are not in the bank account: {0}").format(", ".join(map(str, unknown))))

	payload = {
		"selected_method": confirm_method,
		"name": project,
		"payment_gateway": "manual",
		"total": sum(q.grand_total for q in quotations),
		"payment_confirmation": payment_confirmation,
		"payment_details": payment_details or "",
		"array_payment": [{k: known[i].get(k) for k in PAYMENT_FIELDS} for i in wanted],
		# Transition only: the AWS handler deployed before CHATBOT-1470 posts to this URL after it
		# records the payments; without it the payments are stored but never reported to the ERP.
		# Read here, never from the browser. The fixed handler ignores it and uses its own URL.
		"confirm_payment_webhook": frappe.db.get_single_value("Rest Config", "confirm_payment_webhook"),
	}
	response = _post_rest_signed(CONFIRM_ROUTE, payload)
	if not response.ok:
		frappe.log_error(
			title="Manual payment confirmation failed",
			message=f"{project}: HTTP {response.status_code} {response.text[:500]}",
		)
		frappe.throw(_("The payment could not be confirmed (HTTP {0}).").format(response.status_code))
