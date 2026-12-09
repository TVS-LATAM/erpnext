"""Reads the VIN off a photo for the Project form camera button (CHATBOT-1472).

The AWS route /image-rekognition refuses unsigned requests, so the browser sends the photo here
and this method forwards the raw bytes to the rest API, signed like a Frappe webhook.
"""

import base64
import binascii

import frappe
import requests
from frappe import _
from frappe.integrations.tvs_aws import SIGNATURE_HEADER, get_signing_secret, sign_body

ROUTE = "/image-rekognition"
# AWS Lambda takes at most 6 MB per request and the binary body arrives base64-encoded (+33 %).
MAX_IMAGE_BYTES = 4 * 1024 * 1024
REQUEST_TIMEOUT_SECONDS = 60


def _rest_url() -> str:
	aws_url = (frappe.db.get_single_value("Rest Config", "aws_url") or "").rstrip("/")
	if not aws_url:
		frappe.throw(_("Rest Config has no AWS URL."))
	return aws_url


@frappe.whitelist(methods=["POST"])
def recognize_vin_image(image: str):
	"""image: the JPEG photo, base64-encoded. Returns {vin, brand, model} as read by AWS."""
	if not (frappe.has_permission("Project", "create") or frappe.has_permission("Project", "write")):
		frappe.throw(_("Not permitted"), frappe.PermissionError)

	try:
		body = base64.b64decode(image or "", validate=True)
	except (binascii.Error, ValueError):
		frappe.throw(_("The image is not valid base64."))
	if not body:
		frappe.throw(_("The image is empty."))
	if len(body) > MAX_IMAGE_BYTES:
		frappe.throw(_("The image is larger than {0} MB.").format(MAX_IMAGE_BYTES // (1024 * 1024)))

	aws_url = _rest_url()
	headers = {"Content-Type": "application/octet-stream", SIGNATURE_HEADER: sign_body(get_signing_secret(aws_url), body)}
	try:
		response = requests.post(f"{aws_url}{ROUTE}", data=body, headers=headers, timeout=REQUEST_TIMEOUT_SECONDS)
	except requests.RequestException:
		frappe.log_error(title="VIN image recognition failed", message=frappe.get_traceback())
		frappe.throw(_("The image recognition service could not be reached. Please try again."))
	if not response.ok:
		frappe.log_error(title="VIN image recognition failed", message=f"HTTP {response.status_code} {response.text[:500]}")
		frappe.throw(_("Image recognition failed (HTTP {0}).").format(response.status_code))
	try:
		return response.json()
	except ValueError:
		frappe.throw(_("Image recognition returned an unreadable answer."))
