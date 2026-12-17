# Copyright (c) 2024, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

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
from frappe.model.document import Document


class QueueSettings(Document):
	# begin: auto-generated types
	# This code is auto-generated. Do not modify anything in this block.

	from typing import TYPE_CHECKING

	if TYPE_CHECKING:
		from erpnext.projects.doctype.job_workload_item.job_workload_item import JobWorkloadItem
		from frappe.types import DF

		auto_move_paused: DF.Check
		aws_url: DF.Data | None
		job_workload_status: DF.Table[JobWorkloadItem]
		fast_lane_enabled: DF.Check
		fast_cars_per_day: DF.Int
		heavy_lane_enabled: DF.Check
		heavy_cars_per_day: DF.Int
		vacations_mode: DF.Check
	# end: auto-generated types
	def validate(self):
		if not self.fast_lane_enabled and not self.heavy_lane_enabled:
			frappe.throw(_("At least one lane must be enabled."))

	def on_update(self):
		if self.aws_url:
			self.notify_aws()

	def notify_aws(self):
		"""Sends the settings to AWS, signed (CHATBOT-1451): /queue-settings/updated rewrites the
		queue's capacity, lanes and vacation mode, so AWS refuses unsigned calls. A failure throws,
		which rolls the save back, as make_post_request did before."""
		aws_url = self.aws_url.rstrip("/")
		body = json.dumps(self.as_dict(convert_dates_to_str=True)).encode("utf8")
		headers = {
			"Content-Type": "application/json",
			SIGNATURE_HEADER: sign_body(get_signing_secret(aws_url), body),
		}
		try:
			response = requests.post(
				f"{aws_url}/queue-settings/updated",
				data=body,
				headers=headers,
				timeout=REQUEST_TIMEOUT_SECONDS,
			)
		except requests.RequestException:
			frappe.log_error(title="Queue Settings sync failed", message=frappe.get_traceback())
			frappe.throw(_("The queue service could not be reached, so the settings were not saved."))
		if not response.ok:
			frappe.log_error(
				title="Queue Settings sync failed",
				message=f"HTTP {response.status_code} {response.text[:500]}",
			)
			frappe.throw(_("The queue service refused the settings (HTTP {0}).").format(response.status_code))

	pass
