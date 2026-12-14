# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Messages about a Quotation that AWS sends to the customer.

The desk buttons used to call AWS straight from the browser, unauthenticated (CHATBOT-1451). The
calls now run here, with the user's permission check, signed like a Frappe webhook.
"""

import frappe
import requests
from frappe import _
from frappe.integrations.tvs_aws import post_signed

from erpnext.projects.manual_payments import _post_rest_signed

EMAIL_ROUTE = "quotation/send-email"
APPROVAL_ROUTE = "/quotation/created"
ANSWERED_STATUSES = ("Approved", "Declined")
RESEND_APPROVAL_STATUSES = ("Draft", "Open", "Replied", "Partially Ordered", "Partially Paid")


def _send(post, route: str, payload: dict, error_title: str = "Quotation message failed") -> None:
	"""Throws unless AWS accepts the message, so the user never sees a false "sent".

	Also used for Sales Invoice messages, which log under their own error_title.
	"""
	try:
		response = post(route, payload)
	except requests.RequestException:
		frappe.log_error(title=error_title, message=frappe.get_traceback())
		frappe.throw(_("No answer from the message service. Check whether the customer received the message before sending it again."))
	if not response.ok:
		frappe.log_error(
			title=error_title,
			message=f"{payload['name']} {route}: HTTP {response.status_code} {response.text[:500]}",
		)
		frappe.throw(_("The message could not be sent (HTTP {0}).").format(response.status_code))


@frappe.whitelist(methods=["POST"])
def send_by_email(name: str) -> None:
	"""Emails a submitted Quotation to its customer."""
	doc = frappe.get_doc("Quotation", name)
	doc.check_permission("write")
	if doc.docstatus != 1 or doc.status in ANSWERED_STATUSES:
		frappe.throw(_("Only a submitted quotation that the customer has not answered can be emailed."))
	_send(_post_rest_signed, EMAIL_ROUTE, {"doctype": "Quotation", "name": doc.name})


@frappe.whitelist(methods=["POST"])
def resend_approval(name: str) -> None:
	"""Sends the customer the WhatsApp message that asks to approve a Quotation again."""
	doc = frappe.get_doc("Quotation", name)
	doc.check_permission("write")
	if doc.status not in RESEND_APPROVAL_STATUSES:
		frappe.throw(_("The approval message cannot be sent for a quotation in status {0}.").format(doc.status))
	_send(
		post_signed,
		APPROVAL_ROUTE,
		{
			"party_name": doc.party_name,
			"customer_name": doc.customer_name,
			"doctype": "Quotation",
			"name": doc.name,
			"grand_total": doc.grand_total,
		},
	)
