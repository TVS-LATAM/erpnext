# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Messages about a Sales Invoice that AWS sends to the customer.

A Client Script used to add a "Resend Whatsapp" button that called AWS straight from the
browser, unsigned. AWS refuses that since CHATBOT-1451, so the button answered 401 while
showing "sent". The call now runs here, with the user's permission check, signed like a
Frappe webhook.
"""

import frappe
from frappe import _
from frappe.integrations.tvs_aws import post_signed

from erpnext.selling.quotation_messages import _send

SEND_ROUTE = "/sales-invoice/send"


@frappe.whitelist(methods=["POST"])
def resend_invoice(name: str) -> None:
	"""Sends a paid Sales Invoice to its customer again, by email and WhatsApp."""
	doc = frappe.get_doc("Sales Invoice", name)
	doc.check_permission("write")
	if doc.docstatus != 1 or doc.is_return or doc.status != "Paid":
		frappe.throw(_("Only a submitted, paid Sales Invoice can be sent to the customer again."))
	_send(post_signed, SEND_ROUTE, {"name": doc.name}, error_title="Sales Invoice message failed")
