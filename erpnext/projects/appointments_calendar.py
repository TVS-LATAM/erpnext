"""Fixed-appointment calendar settings, sent to AWS from the server, signed (CHATBOT-1451).

The chat-bot routes POST /appointments/{limit,min-days,booking-open-from,booking-open-until,
fixed-appointments} decide how many Fixed appointments fit in a day and when customers may
book. They used to accept anyone; now they accept only calls signed like a Frappe webhook. The
erp-calendar component in the desk calls the methods below with the user's session, and they
forward the change signed. Reads (GET /appointments/*) still go straight from the browser.
"""

import json

import frappe
import requests
from frappe import _
from frappe.integrations.tvs_aws import SIGNATURE_HEADER, get_aws_url, get_signing_secret, sign_body
from frappe.utils import cint, getdate

REQUEST_TIMEOUT_SECONDS = 60
FIXED_APPOINTMENTS_ROUTE = "/appointments/fixed-appointments"


def _calendar_url() -> str:
	"""The chat-bot API, as erp-calendar and the holiday list already read it."""
	aws_url = (frappe.db.get_single_value("Whatsapp Config", "aws_url") or "").rstrip("/")
	if not aws_url:
		frappe.throw(_("Whatsapp Config has no AWS URL."))
	return aws_url


def _signing_secret(calendar_url: str) -> str:
	"""No ERP webhook points at the chat-bot API, but every AWS service of a stage verifies the
	same secret, so the one on the Queue Settings host is used when the calendar host has none."""
	try:
		return get_signing_secret(calendar_url)
	except frappe.ValidationError:
		frappe.clear_messages()
		return get_signing_secret(get_aws_url())


def post_calendar_signed(route: str, payload: dict) -> requests.Response:
	"""POSTs payload to the chat-bot route, signed. No permission check: callers do it, or run
	from a document event that Frappe already authorised. Network errors propagate."""
	calendar_url = _calendar_url()
	body = json.dumps(payload).encode("utf8")
	return requests.post(
		f"{calendar_url}{route}",
		data=body,
		headers={
			"Content-Type": "application/json",
			SIGNATURE_HEADER: sign_body(_signing_secret(calendar_url), body),
		},
		timeout=REQUEST_TIMEOUT_SECONDS,
	)


def send_calendar_change(route: str, payload: dict):
	"""Sends the change and returns AWS's JSON answer. Throws, so nothing looks saved, on failure."""
	try:
		response = post_calendar_signed(route, payload)
	except requests.RequestException:
		frappe.log_error(title="Calendar change failed", message=frappe.get_traceback())
		frappe.throw(_("The calendar service could not be reached. Please try again."))
	if not response.ok:
		frappe.log_error(
			title="Calendar change failed",
			message=f"{route} HTTP {response.status_code} {response.text[:500]}",
		)
		frappe.throw(_("The calendar could not be updated (HTTP {0}).").format(response.status_code))
	try:
		return response.json()
	except ValueError:
		frappe.throw(_("The calendar service returned an unreadable answer."))


def _check_permission():
	# Same rule as reorder_queue (C4): changing the calendar changes the queue's capacity.
	frappe.has_permission("Queue Settings", "write", throw=True)


def _days(value, label: str) -> int:
	days = cint(value)
	if days < 0 or str(value).strip() not in (str(days), f"{days}.0"):
		frappe.throw(_("{0} must be a whole number of 0 or more.").format(label))
	return days


@frappe.whitelist(methods=["POST"])
def set_limit(limit):
	_check_permission()
	return send_calendar_change(
		"/appointments/limit", {"limit": _days(limit, _("Fixed appointments per day"))}
	)


@frappe.whitelist(methods=["POST"])
def set_min_days(min_days):
	_check_permission()
	return send_calendar_change("/appointments/min-days", {"min_days": _days(min_days, _("Minimum notice"))})


@frappe.whitelist(methods=["POST"])
def set_booking_open_from(booking_open_from_days):
	_check_permission()
	days = _days(booking_open_from_days, _("Booking opens"))
	return send_calendar_change("/appointments/booking-open-from", {"booking_open_from_days": days})


@frappe.whitelist(methods=["POST"])
def set_booking_open_until(booking_open_until_days):
	_check_permission()
	days = _days(booking_open_until_days, _("Booking closes"))
	return send_calendar_change("/appointments/booking-open-until", {"booking_open_until_days": days})


@frappe.whitelist(methods=["POST"])
def switch_fixed_appointment(date):
	"""Blocks the day if it is open, opens it if it is blocked. date: any form getdate reads."""
	_check_permission()
	if not date:
		frappe.throw(_("A date is required."))
	return send_calendar_change(FIXED_APPOINTMENTS_ROUTE, {"date": getdate(date).isoformat()})
