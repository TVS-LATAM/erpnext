// Copyright (c) 2015, Frappe Technologies Pvt. Ltd. and Contributors
// License: GNU General Public License v3. See license.txt

// Import payment validation module
frappe.provide('erpnext.projects.payment_validation');

frappe.ui.form.on("Project", {
	setup(frm) {
		// Cargar el módulo de validación de pagos al inicio
		console.log("Project setup - Loading payment validation module");
		frm.make_methods = {
			Timesheet: () => {
				open_form(frm, "Timesheet", "Timesheet Detail", "time_logs");
			},
			"Purchase Order": () => {
				open_form(frm, "Purchase Order", "Purchase Order Item", "items");
			},
			"Purchase Receipt": () => {
				open_form(frm, "Purchase Receipt", "Purchase Receipt Item", "items");
			},
			"Purchase Invoice": () => {
				open_form(frm, "Purchase Invoice", "Purchase Invoice Item", "items");
			},
		};
	},
	onload: function (frm) {
		// Concurrent-edit safety net: keep a snapshot of the values as loaded from
		// the server and wrap frm.save so a timestamp conflict (another user saved
		// the same Project first) reloads their changes and re-applies THIS user's
		// edits instead of losing them on refresh. See installProjectConflictRecovery.
		frm.__server_doc = $.extend(true, {}, frm.doc);
		installProjectConflictRecovery(frm);

		const so = frm.get_docfield("sales_order");
		so.get_route_options_for_new_doc = () => {
			if (frm.is_new()) return {};
			return {
				customer: frm.doc.customer,
				project_name: frm.doc.name,
			};
		};

		frm.set_query("user", "users", function () {
			return {
				query: "erpnext.projects.doctype.project.project.get_users_for_project",
			};
		});

		frm.set_query("department", function (doc) {
			return {
				filters: {
					company: doc.company,
				},
			};
		});

		// sales order
		frm.set_query("sales_order", function () {
			var filters = {
				project: ["in", frm.doc.__islocal ? [""] : [frm.doc.name, ""]],
				company: frm.doc.company,
			};

			if (frm.doc.customer) {
				filters["customer"] = frm.doc.customer;
			}

			return {
				filters: filters,
			};
		});

		frm.set_query("cost_center", () => {
			return {
				filters: {
					company: frm.doc.company,
				},
			};
		});

		frm.set_query('quotations', function () {
			var filters = [
				['status', '=', 'Draft']
			]

			return {
				filters,
			}
		})

		frm.set_query('sales_invoice', function () {
			const filters = [
				['status', '=', 'Unpaid']
			]
			return { filters }
		})

		frappe.realtime.off("docinfo_update");
		frappe.realtime.on('docinfo_update', (data) => {
			if (data.key === "attachment_logs") {
				insertCarousel(frm)
			}
		})

		const sidebar = $(".layout-side-section");

		if (sidebar.is(':visible')) {
			sidebar.hide();
		}
	},

	refresh: async function (frm) {
		if (frm.doc.__islocal) {
			frm.web_link && frm.web_link.remove();
		} else {
			frm.add_web_link("/projects?project=" + encodeURIComponent(frm.doc.name));
			frm.trigger("show_dashboard");
		}

		if (!frm.is_new()) {
			frm.trigger("setup_checklist_buttons");
		}

		const isWorkshopViewer = await erpnext.utils.isWorkshopViewer(frm);
		const isMechanic = await erpnext.utils.isMechanic(frm);
		const isJuniorMechanic = await erpnext.utils.isJuniorMechanic(frm);
		const isSeniorMechanic = await erpnext.utils.isSeniorMechanic(frm);

		if (!frm.is_new() && !isWorkshopViewer && !isMechanic && !isJuniorMechanic && !isSeniorMechanic) {
			frm.add_custom_button(__('Generate Quotation'), async () => {
				const doc = await frappe.model.get_new_doc('Quotation');
				doc.party_name = frm.doc.customer;
				frappe.new_doc('Quotation', {
					project_name: frm.doc.name,
					party_name: frm.doc.customer,
					quotation_to: 'Customer'
				});
			});

			insertValidateBankTransferPaymentButton(frm);
			insertTranslation(frm)
			viewCustomerDetails(frm);
		}
		if (isMechanic || isJuniorMechanic || isSeniorMechanic) {
			installQuotationItems(frm);
			insertCarousel(frm);
			insertVinSearchButton(frm);
		}

		if (!isWorkshopViewer && !isMechanic && !isJuniorMechanic && !isSeniorMechanic) {
			installChat(frm);
			installQuotationItems(frm);
			insertCarousel(frm);
			insertVinSearchButton(frm);
			insertResendPaymentLink(frm);
			insertUpdateQueuePositionButton(frm);
			insertLoanCarButton(frm)
			frm.trigger("set_custom_buttons");
		} else {
			const sidebar = $(".layout-side-section");
			if (sidebar.is(':visible')) {
				sidebar.hide();
			}
		}
		if (!frm.previous_status) {
			frm.previous_status = frm.doc.status
		}

		hideProjectToolbarButtons(frm);
	},

	after_save: function (frm) {
		// New baseline after a clean save so the next conflict diff is correct.
		frm.__server_doc = $.extend(true, {}, frm.doc);
	},

	setup_checklist_buttons: function (frm) {
		["Arrival Checklist", "Job Checklist", "Quality Control Checklist", "DSG Oil Change Checklist"].forEach((doctype) => {
			frm.add_custom_button(
				__(doctype),
				() => openOrCreateChecklist(doctype, frm),
				__("Checklists")
			);
		});

		insertViewChecklistsButton(frm);
	},

	set_custom_buttons: function (frm) {
		if (!frm.is_new()) {
			frm.add_custom_button(
				__("Duplicate Project with Tasks"),
				() => {
					frm.events.create_duplicate(frm);
				},
				__("Actions")
			);

			frm.add_custom_button(
				__("Update Total Purchase Cost"),
				() => {
					frm.events.update_total_purchase_cost(frm);
				},
				__("Actions")
			);

			frm.trigger("set_project_status_button");

			if (frappe.model.can_read("Task")) {
				frm.add_custom_button(
					__("Gantt Chart"),
					function () {
						frappe.route_options = {
							project: frm.doc.name,
						};
						frappe.set_route("List", "Task", "Gantt");
					},
					__("View")
				);

				frm.add_custom_button(
					__("Kanban Board"),
					() => {
						frappe
							.call(
								"erpnext.projects.doctype.project.project.create_kanban_board_if_not_exists",
								{
									project: frm.doc.name,
								}
							)
							.then(() => {
								frappe.set_route("List", "Task", "Kanban", frm.doc.project_name);
							});
					},
					__("View")
				);
			}
		}
	},

	update_total_purchase_cost: function (frm) {
		frappe.call({
			method: "erpnext.projects.doctype.project.project.recalculate_project_total_purchase_cost",
			args: { project: frm.doc.name },
			freeze: true,
			freeze_message: __("Recalculating Purchase Cost against this Project..."),
			callback: function (r) {
				if (r && !r.exc) {
					frappe.msgprint(__("Total Purchase Cost has been updated"));
					frm.refresh();
				}
			},
		});
	},

	set_project_status_button: function (frm) {
		frm.add_custom_button(
			__("Set Project Status"),
			() => frm.events.get_project_status_dialog(frm).show(),
			__("Actions")
		);
	},

	get_project_status_dialog: function (frm) {
		const dialog = new frappe.ui.Dialog({
			title: __("Set Project Status"),
			fields: [
				{
					fieldname: "status",
					fieldtype: "Select",
					label: "Status",
					reqd: 1,
					options: "Completed\nCancelled",
				},
			],
			primary_action: function () {
				frm.events.set_status(frm, dialog.get_values().status);
				dialog.hide();
			},
			primary_action_label: __("Set Project Status"),
		});
		return dialog;
	},

	create_duplicate: function (frm) {
		return new Promise((resolve) => {
			frappe.prompt("Project Name", (data) => {
				frappe
					.xcall("erpnext.projects.doctype.project.project.create_duplicate_project", {
						prev_doc: frm.doc,
						project_name: data.value,
					})
					.then(() => {
						frappe.set_route("Form", "Project", data.value);
						frappe.show_alert(__("Duplicate project has been created"));
					});
				resolve();
			});
		});
	},

	set_status: function (frm, status) {
		frappe.confirm(__("Set Project and all Tasks to status {0}?", [__(status).bold()]), () => {
			frappe
				.xcall("erpnext.projects.doctype.project.project.set_project_status", {
					project: frm.doc.name,
					status: status,
				})
				.then(() => {
					frm.reload_doc();
				});
		});
	},
	before_save: async function (frm) {
		if (frm.doc.__islocal) {
			frm.previous_status = null;
			frm.previous_remote_diagnose_status = null;
			return;
		}
		const previousStatus = frm.previous_status;
		const currentRemoteDiagnoseStatus = frm.doc.remote_diagnose_status;
		const previousRemoteDiagnoseStatus = frm.previous_remote_diagnose_status;
		if (currentRemoteDiagnoseStatus === "After diagnosis" && previousRemoteDiagnoseStatus === "In diagnosis") {
			showSentMessageAfterRemoteDiagnoseDialog(frm.docname);
		}
		const isMechanic = await erpnext.utils.isMechanic(this.frm);
		const isJuniorMechanic = await erpnext.utils.isJuniorMechanic(this.frm);

		// Only block and notify when attempting to change the status field
		if ((isMechanic || isJuniorMechanic) && frm.doc.status !== previousStatus) {
			frm.doc.status = previousStatus;
			showMessageNotAllowedUpdateStatus();
		}
		frm.previous_status = frm.doc.status;
		frm.previous_remote_diagnose_status = frm.doc.remote_diagnose_status;
	},
	status: async function (frm) {
		let new_value = frm.doc.status;

		if (new_value === "Quality check approved") {
			const incomplete_requirements = frm.doc.requirements.filter(requirement => !requirement.completed)

			const quotations = await frappe.db.get_list("Quotation", {
				filters: [
					['project_name', '=', frm.docname],
					['status', "!=", "Approved"],
					['status', "!=", "Ordered"]
				],
				fields: ["name", "status"]
			})

			if (!quotations?.length && !incomplete_requirements.length) return

			showConfirmationDialog(frm, quotations, incomplete_requirements)
		}

		if (new_value === "Completed") {
			const loan_car = await frappe.db.get_list('Loan car', { fields: ["name", "status"], filters: [["project", "=", frm.docname], ["status", "!=", "Paid"], ["status", "!=", "Done"], ["status", "!=", "Cancelled"]] })

			if (loan_car.length) {
				frm.undo_manager.undo();
				showLoanCarNotPaidAlert(loan_car[0]);
				return;
			}
		}

		if (["Completed", "Cancelled", "No response from customer"].includes(new_value)) {
			showDoneStatusQueueDialog(frm, new_value);
		}

		if (new_value === "In parking") {
			deactivateChatbot(frm.doc.custom_customers_phone_number)
		}
	},
	validate: function (frm) {
		const regex = /^(?=.*[a-zA-Z0-9])[\s\S]{4,}$/g

		if (!regex.test(frm.doc.plate)) {
			frappe.msgprint(__('Please enter a valid license plate. It cannot be empty or contain only special characters.'));
			frappe.validated = false;
		}
	}
});

// --- Concurrent-edit conflict recovery -------------------------------------
// When two users edit the same Project, the second save is rejected by Frappe's
// timestamp check ("Document has been modified after you have opened it") and a
// naive reload throws away the second user's edits. This wraps frm.save: on that
// specific conflict it pulls the other user's changes, re-applies THIS user's
// edited fields on top, and asks them to Save again — nobody loses work. Other
// (non-conflict) errors keep Frappe's default behaviour.

// Fieldtypes that hold no scalar value we can diff/re-apply. Child tables are
// intentionally excluded — auto-merging grid rows is unsafe.
const CONFLICT_SKIP_FIELDTYPES = new Set([
	"Section Break", "Column Break", "Tab Break", "HTML", "Button", "Fold",
	"Heading", "Table", "Table MultiSelect", "Image",
]);

// Fieldtypes whose stored value is rich HTML (e.g. Text Editor). In the conflict
// picker we must NOT render that HTML — no client-side sanitizer ships with this
// Frappe, so rendering raw stored markup would be an XSS vector. We show a readable
// plain-text preview instead; the value actually saved is still the full field value.
const CONFLICT_HTML_FIELDTYPES = new Set([
	"Text Editor", "HTML Editor", "Markdown Editor", "Code",
]);

// Converts rich-text HTML to readable plain text with line breaks preserved.
// DOMParser("text/html") builds an inert document — scripts don't run and no
// resources are fetched — and we only ever read textContent, so this is safe.
function conflictHtmlToText(html) {
	const withBreaks = cstr(html)
		.replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, "\n")
		.replace(/<br\s*\/?>/gi, "\n");
	try {
		const doc = new DOMParser().parseFromString(withBreaks, "text/html");
		return (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
	} catch (e) {
		return cstr(html);
	}
}

// Patched once per session. frm.save() RESOLVES (not rejects) on a conflict when
// no on_error is passed — which is exactly what the Save button / Ctrl+S do — so
// wrapping frm.save is useless. We patch the lower-level frappe.ui.form.save,
// where the server response `r` (with r.exc on a timestamp conflict) is available.
let __project_conflict_patch_installed = false;
let __project_orig_form_save = null;

function installProjectConflictRecovery(frm) {
	if (__project_conflict_patch_installed) return;
	__project_conflict_patch_installed = true;

	__project_orig_form_save = frappe.ui.form.save;

	frappe.ui.form.save = function (frm, action, callback, btn) {
		// Only guard real updates to existing Project docs; everything else is untouched.
		if (frm.doctype !== "Project" || action === "cancel" || frm.is_new() || !frm.doc.name) {
			return __project_orig_form_save(frm, action, callback, btn);
		}

		// Our own recovery auto-save re-enters here — let it pass straight through
		// so it can't recurse into another recovery.
		if (frm.__conflict_autosaving) {
			return __project_orig_form_save(frm, action, callback, btn);
		}

		// Capture this user's edits BEFORE the save is attempted.
		const my_changes = getProjectLocalChanges(frm);

		// Fallback: if a conflict still slips through (two people save at the very
		// same moment), recover instead of running the default handling that shows
		// the scary dialog and lets the reload wipe this user's work.
		const wrapped_cb = async function (r) {
			if (r && r.exc) {
				const info = await getProjectDbInfo(frm);
				if (info && info.modified && info.modified !== frm.doc.modified) {
					await recoverProjectConflict(frm, my_changes);
					return; // handled — data preserved, skip default error handling
				}
			}
			return callback(r);
		};

		// Preflight: has another user saved since we loaded? If so, merge their
		// change in first so THIS save never triggers the conflict dialog at all.
		getProjectDbInfo(frm)
			.then((info) => {
				if (info && info.modified && info.modified !== frm.doc.modified) {
					$(btn).prop("disabled", false);
					return recoverProjectConflict(frm, my_changes);
				}
				return __project_orig_form_save(frm, action, wrapped_cb, btn);
			})
			.catch(() => {
				// Preflight failed (e.g. offline) — attempt the save with the fallback guard.
				__project_orig_form_save(frm, action, wrapped_cb, btn);
			});
	};
}

async function getProjectDbInfo(frm) {
	const r = await frappe.db.get_value(frm.doctype, frm.doc.name, ["modified", "modified_by"]);
	return r && r.message ? r.message : null;
}

function getProjectLocalChanges(frm) {
	const changes = {};
	const base = frm.__server_doc || {};
	(frm.meta.fields || []).forEach((df) => {
		if (CONFLICT_SKIP_FIELDTYPES.has(df.fieldtype)) return;
		const f = df.fieldname;
		if (frm.doc[f] !== base[f]) {
			changes[f] = frm.doc[f];
		}
	});
	return changes;
}

const cstrEq = (a, b) => cstr(a) === cstr(b);

// Three-way merge against the other user's saved version:
//   ancestor = frm.__server_doc (the values THIS client loaded — common ancestor)
//   theirs   = the reloaded server values (the user who saved first)
//   mine     = my_changes[field]
// Fields only I changed auto-merge. Fields we BOTH changed to different values are
// true conflicts: the user picks which version to keep per field, then it saves.
async function recoverProjectConflict(frm, my_changes) {
	// Capture the common ancestor for my changed fields BEFORE reload overwrites it.
	const ancestor = frm.__server_doc || {};
	const ancestorVals = {};
	Object.keys(my_changes).forEach((f) => {
		ancestorVals[f] = ancestor[f];
	});

	// Pull the other user's version (their edits + who saved + fresh timestamp).
	frm.doc.__unsaved = 0; // avoid the "unsaved changes" navigation guard
	await frm.reload_doc();
	frm.__server_doc = $.extend(true, {}, frm.doc);
	let other_user = frm.doc.modified_by;

	// Classify each of my edited fields.
	const autoFields = []; // only I changed → safe to keep mine
	const conflicts = []; // we both changed to different values → ask the user
	Object.keys(my_changes).forEach((f) => {
		const mine = my_changes[f];
		const theirs = frm.doc[f];
		if (cstrEq(theirs, ancestorVals[f])) {
			autoFields.push(f); // they didn't touch this field
		} else if (cstrEq(mine, theirs)) {
			// we independently ended up with the same value — nothing to do
		} else {
			const df = frappe.meta.get_docfield(frm.doctype, f);
			conflicts.push({ field: f, mine, theirs, fieldtype: df ? df.fieldtype : "Data" });
		}
	});

	// Build the final value map to apply on top of their version.
	const resolved = {};
	autoFields.forEach((f) => {
		resolved[f] = my_changes[f];
	});

	if (conflicts.length) {
		const choices = await showConflictResolutionDialog(frm, other_user, conflicts);
		if (choices) {
			conflicts.forEach((c) => {
				resolved[c.field] = choices[c.field] === "theirs" ? c.theirs : c.mine;
			});
		}
		// choices === null → user chose to discard their own conflicting edits;
		// keep theirs (already loaded), apply only the non-conflicting autoFields.
	}

	// MUST be awaited. frm.set_value only raises the dirty flag from inside the
	// model's "*" change handler, which frappe.run_serially schedules on a
	// microtask. Calling it fire-and-forget left frm.is_dirty() === false on the
	// very next line, so the "nothing of ours left to save" shortcut below fired
	// and told the user "merged and saved" while the merged values were never
	// written — the edit was gone on refresh.
	const applyResolved = async () => {
		for (const f of Object.keys(resolved)) {
			// frm.set_value throws for fields with no rendered control (e.g. hidden
			// by permlevel); write those straight to the model so one such field
			// can't abort the whole merge.
			if (frm.get_field(f)) {
				await frm.set_value(f, resolved[f]);
			} else {
				await frappe.model.set_value(frm.doctype, frm.docname, f, resolved[f]);
			}
		}
	};
	await applyResolved();

	const touched = Object.keys(resolved);
	if (!frm.is_dirty()) {
		// Everything resolved to their version — nothing of ours left to save.
		return showConflictResolvedModal(frm, other_user, touched, true, conflicts.length > 0);
	}

	// Auto-save the merged document. A short retry loop covers the rare case of
	// yet another save landing while we merge. __conflict_autosaving keeps this
	// save from re-entering recovery; frm.save() still runs validate/before_save.
	frm.__conflict_autosaving = true;
	try {
		for (let attempt = 0; attempt < 3; attempt++) {
			// Make sure we're on top of the very latest before writing.
			const info = await getProjectDbInfo(frm);
			if (info && info.modified && info.modified !== frm.doc.modified) {
				other_user = info.modified_by;
				frm.doc.__unsaved = 0;
				await frm.reload_doc();
				frm.__server_doc = $.extend(true, {}, frm.doc);
				await applyResolved();
				if (!frm.is_dirty()) {
					return showConflictResolvedModal(frm, other_user, touched, true, conflicts.length > 0);
				}
			}

			await frm.save();

			if (!frm.is_dirty()) {
				frm.__server_doc = $.extend(true, {}, frm.doc);
				return showConflictResolvedModal(frm, other_user, touched, true, conflicts.length > 0);
			}
		}
		// Couldn't auto-save after retries — data is on screen, ask the user.
		showConflictResolvedModal(frm, other_user, touched, false, conflicts.length > 0);
	} catch (e) {
		// e.g. validation failed on the merged doc — keep the user's data on screen.
		console.error("Project conflict auto-save failed", e);
		showConflictResolvedModal(frm, other_user, touched, false, conflicts.length > 0);
	} finally {
		frm.__conflict_autosaving = false;
	}
}

// Per-field conflict picker. Resolves to { field: "mine" | "theirs" }, or null if
// the user chooses to discard their own conflicting edits and keep the other user's.
async function showConflictResolutionDialog(frm, other_user_id, conflicts) {
	const who = await resolveUserName(other_user_id);
	const esc = (v) => frappe.utils.escape_html(cstr(v));
	// Render a readable, ESCAPED preview. Rich-text (Text Editor) values are first
	// flattened to plain text so we never inject stored HTML into the DOM.
	const valBox = (v, fieldtype) => {
		const readable = CONFLICT_HTML_FIELDTYPES.has(fieldtype) ? conflictHtmlToText(v) : cstr(v);
		const s = frappe.utils.escape_html(readable);
		return s
			? `<div style="white-space:pre-wrap;word-break:break-word;margin-top:4px;max-height:160px;overflow:auto;">${s}</div>`
			: `<div style="margin-top:4px;color:#9ca3af;font-style:italic;">${__("(empty)")}</div>`;
	};

	return new Promise((resolve) => {
		const rows = conflicts
			.map((c, i) => {
				const label = esc(__(frappe.meta.get_label(frm.doctype, c.field)));
				return `
			<div style="margin-bottom:18px;">
				<div style="font-weight:600;margin-bottom:8px;">${label}</div>
				<label class="pcr-opt" style="display:block;border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;margin-bottom:8px;cursor:pointer;">
					<span><input type="radio" name="pcr_${i}" value="mine" checked style="margin-right:8px;"><b>${__("Your version")}</b></span>
					${valBox(c.mine, c.fieldtype)}
				</label>
				<label class="pcr-opt" style="display:block;border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;cursor:pointer;">
					<span><input type="radio" name="pcr_${i}" value="theirs" style="margin-right:8px;"><b>${esc(who)} — ${__("their version")}</b></span>
					${valBox(c.theirs, c.fieldtype)}
				</label>
			</div>`;
			})
			.join("");

		const d = new frappe.ui.Dialog({
			title: __("Resolve editing conflict"),
			size: "large",
			fields: [{ fieldtype: "HTML", fieldname: "body" }],
			primary_action_label: __("Keep selected & Save"),
			primary_action: () => {
				const choices = {};
				conflicts.forEach((c, i) => {
					const sel = d.$wrapper.find(`input[name="pcr_${i}"]:checked`).val() || "mine";
					choices[c.field] = sel;
				});
				d.hide();
				resolve(choices);
			},
			secondary_action_label: __("Discard my changes"),
			secondary_action: () => {
				d.hide();
				resolve(null);
			},
		});

		d.fields_dict.body.$wrapper.html(`
			<div style="font-size:13px;line-height:1.5;">
				<p style="margin:0 0 14px;"><b>${esc(who)}</b> ${__(
					"edited the same field(s) and saved first. Choose which version to keep for each:"
				)}</p>
				${rows}
			</div>
		`);

		// Highlight the selected option for clarity.
		const paint = () => {
			d.$wrapper.find(".pcr-opt").each(function () {
				const checked = $(this).find("input[type=radio]").prop("checked");
				$(this).css({
					"border-color": checked ? "#2563eb" : "#e5e7eb",
					background: checked ? "#eff6ff" : "#fff",
				});
			});
		};
		d.$wrapper.on("change", "input[type=radio]", paint);
		d.show();
		paint();
	});
}

async function resolveUserName(user_id) {
	if (!user_id) return __("another user");
	try {
		const r = await frappe.db.get_value("User", user_id, "full_name");
		return (r && r.message && r.message.full_name) || user_id;
	} catch (e) {
		return user_id;
	}
}

async function showConflictResolvedModal(frm, other_user_id, fields, saved, hadConflicts) {
	const who = await resolveUserName(other_user_id);
	const esc = (v) => frappe.utils.escape_html(String(v));

	const labels = fields.map((f) => __(frappe.meta.get_label(frm.doctype, f)));
	const list_html = labels.length
		? `<ul style="margin:6px 0 0 18px;padding:0;">${labels.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`
		: `<p style="margin:6px 0 0;color:#6b7280;">${__("No field of yours needed re-applying.")}</p>`;

	const saved_msg = hadConflicts
		? __("Your selected versions were saved.")
		: __("Your changes were merged and saved.");

	const status_html = saved
		? `<p style="margin:14px 0 0;padding:10px 12px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;color:#166534;">
			✔ <b>${saved_msg}</b>
		   </p>`
		: `<p style="margin:14px 0 0;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;color:#92400e;">
			${__("We couldn't auto-save. Your changes are still on screen — please press Save.")}
		   </p>`;

	const intro = hadConflicts
		? __("Your edits were merged with the latest version. These fields were saved:")
		: labels.length
			? __("Your edits were kept and merged into the latest version:")
			: __("Your view has been updated to the latest version.");

	const d = new frappe.ui.Dialog({
		title: __("This Project was updated by another user"),
		fields: [{ fieldtype: "HTML", fieldname: "body" }],
		primary_action_label: __("OK"),
		primary_action: () => d.hide(),
	});

	d.fields_dict.body.$wrapper.html(`
		<div style="font-size:13px;line-height:1.55;">
			<p style="margin:0;">
				<b>${esc(who)}</b> ${__("saved changes to this Project while you were editing it.")}
			</p>
			<p style="margin:12px 0 0;">${intro}</p>
			${labels.length ? list_html : ""}
			${status_html}
		</div>
	`);

	d.show();
}
// ---------------------------------------------------------------------------

function showConfirmationDialog(frm, quotations, incomplete_requirements) {
	const dialog = new frappe.ui.Dialog({
		title: 'Confirm',
		fields: buildFields(frm, quotations, incomplete_requirements),
		primary_action_label: 'Confirm',
		primary_action: function () {
			dialog.hide();
		},
		secondary_action_label: 'Cancel',
		secondary_action: function () {
			frm.undo_manager.undo();
			dialog.hide();
		}
	});

	dialog.$wrapper.find('.modal-header .modal-actions').hide();
	dialog.$wrapper.modal({ backdrop: 'static', keyboard: false })

	dialog.show();
}

function showDoneStatusQueueDialog(frm, new_status) {
	const dialog = new frappe.ui.Dialog({
		title: 'Confirm',
		fields: [
			{
				fieldtype: 'HTML',
				options: `<p>Moving this project to <strong>${new_status}</strong> will update queue positions and customers in the queue will be notified. Are you sure you want to proceed?</p>`
			}
		],
		primary_action_label: 'Confirm',
		primary_action: function () {
			dialog.hide();
		},
		secondary_action_label: 'Cancel',
		secondary_action: function () {
			frm.undo_manager.undo();
			dialog.hide();
		}
	});

	dialog.$wrapper.find('.modal-header .modal-actions').hide();
	dialog.$wrapper.modal({ backdrop: 'static', keyboard: false });

	dialog.show();
}

function showLoanCarNotPaidAlert(loan_car) {
	const dialog = new frappe.ui.Dialog({
		title: 'Loan Car Alert',
		fields: [
			{
				fieldtype: 'HTML',
				options: `<p>Loan car: <a href="/app/loan-car/${loan_car.name}" target="__blank">${loan_car.name}</a> is is status: ${loan_car.status}</p> `
			},
		],
		primary_action_label: 'Ok',
		primary_action: function () {
			dialog.hide();
		},
	});

	dialog.$wrapper.find('.modal-header .modal-actions').hide();
	dialog.$wrapper.modal({ backdrop: 'static', keyboard: false })

	dialog.show();
}

function buildFields(frm, quotations, incomplete_requirements) {
	const quotation_fields = [
		{
			fieldtype: 'HTML',
			options: `<h3>Pending Quotations</h3> `
		},
		{
			fieldtype: 'HTML',
			options: `<p>Client <a href="/app/customer/${frm.doc.customer}"><strong>${frm.doc.customer}</strong></a> with project <strong>${frm.docname}</strong> has the following quotation pending approval:</p> `
		},
		{
			fieldtype: 'HTML',
			options: `
				<ul style="border-bottom: 1px solid black;padding-bottom:1rem;">
				${quotations.map(quotation => `<li><strong>Quotation:</strong> <a href="/app/quotation/${quotation.name}" target="__blank">${quotation.name}</a>, <strong>Status:</strong> ${quotation.status}.</li>\n`)}
				</ul>
			`
		}
	]
	const requirements_fields = [
		{
			fieldtype: 'HTML',
			options: `<h3>Incomplete Client Requirements</h3> `
		},
		{
			fieldtype: 'HTML',
			options: `
				<ul>
				${incomplete_requirements.map(item => `<li><strong>Requirement:</strong> ${item.requirement}</li>\n`)}
				</ul>
			`
		},
	]
	const question_field = {
		fieldtype: 'HTML',
		options: `
			<p>Are you sure you want to proceed? ${quotations.length ? "The quotations listed will not be included in the invoice" : ""}</p>
		`
	}

	let fields = []

	if (quotations.length) {
		fields.push(...quotation_fields)
	}

	if (incomplete_requirements.length) {
		fields.push(...requirements_fields)
	}

	fields.push(question_field)

	return fields
}

let instaling = false;
async function installChat(frm) {
	if (document.querySelector('#chat-container')) {
		document.querySelector('#chat-container').remove();
	}
	frm.page.container.removeClass("full-width");
	if (instaling) return;
	instaling = true;
	if (!frm.is_new()) {
		const { 0: conversation } = await frappe.db.get_list('Conversation', {
			filters: [['from', '=', frm.doc.custom_customers_phone_number]],
			fields: ["*"]
		});

		if (!conversation) {
			instaling = false;
			return;
		};
		const chatContainer = document.createElement('div')

		const button = document.createElement('button')
		button.classList.add('btn', 'btn-default', 'ellipsis')
		button.textContent = 'Toggle WhatsApp'
		button.addEventListener('click', () => {
			if (chatContainer.style.display === 'none') {
				chatContainer.style.display = 'block';
			} else {
				chatContainer.style.display = 'none';
			}
		})

		document.querySelector('#custom_actions')
			.innerHTML = '';
		document.querySelector('#custom_actions')
			.appendChild(button)

		chatContainer.id = 'chat-container'
		const chat = document.createElement('erp-chat')
		const section = document.querySelector('#page-Project > div.container.page-body > div.page-wrapper > div > div.row.layout-main')

		const { aws_url } = await frappe.db.get_doc('Whatsapp Config')
		chat.setAttribute('url', aws_url)
		chat.setAttribute('user-name', frappe.user_info().fullname)

		// Realtime wiring lives inside the component now — it subscribes to
		// `msg-{id}` / `translation-{id}` off the conversation we pass to
		// setConversation. (Previously this hooked `translation-${frm.doc.name}`,
		// i.e. the Project name, so translations never reached the chat here.)
		frappe.require('erp-whatsapp-chat.bundle.js')
			.then(() => {
				chatContainer.appendChild(chat)
				section.appendChild(chatContainer)
				setTimeout(() => {
					chat._instance.exposed.setFrappe(frappe)
					chat._instance.exposed.setConversation(conversation)
				}, 100);
			})


		frm.page.container.addClass("full-width");
	}
	instaling = false;
}

let is_quotation_installed = false;
function installQuotationItems(frm) {
	if (frm.is_new()) return;
	if (is_quotation_installed) return;

	const container = document.querySelector('div[data-fieldname="customer_details"] .section-body');
	if (!container) {
		return;
	}

	// Eliminar el componente existente si está presente
	const existingComponent = container.querySelector("erp-quotation-items");
	if (existingComponent) {
		existingComponent.remove();
	}

	is_quotation_installed = true;

	// Crear un contenedor adicional para manejar el desbordamiento
	const wrapper = document.createElement("div");
	wrapper.style.width = '100%';  // Ajusta al tamaño del contenedor
	wrapper.style.overflow = 'auto';  // Permite el scroll si es necesario

	frappe.require("erp-quotation-items.bundle.js").then(() => {
		const element = document.createElement("erp-quotation-items");
		element.style.width = '100%';  // Asegura que el componente no exceda el contenedor
		element.style.maxWidth = '100%';  // Evita que el componente se expanda más allá del contenedor
		element.style.boxSizing = 'border-box';  // Incluye padding y border en el ancho total
		element.style.display = 'block';  // Asegura que el componente se comporte como un bloque

		// Añadir el componente al contenedor wrapper
		wrapper.appendChild(element);
		container.appendChild(wrapper);

		// Forzar un redibujado del contenedor
		container.style.overflow = 'hidden';  // Establecer overflow a hidden
		container.offsetHeight;  // Forzar un reflujo
		container.style.overflow = 'auto';  // Restaurar overflow a auto

		setTimeout(() => {
			element._instance.exposed.setFrappe(frappe);
			element._instance.exposed.setProjectName(frm.doc.name);
			element._instance.exposed.setUserSession(frappe.session)
			is_quotation_installed = false;
		}, 100);
	}).catch((err) => {
		console.error("Error loading erp-quotation-items", err);
		is_quotation_installed = false;
	});
}

function open_form(frm, doctype, child_doctype, parentfield) {
	frappe.model.with_doctype(doctype, () => {
		let new_doc = frappe.model.get_new_doc(doctype);

		// add a new row and set the project
		let new_child_doc = frappe.model.get_new_doc(child_doctype);
		new_child_doc.project = frm.doc.name;
		new_child_doc.parent = new_doc.name;
		new_child_doc.parentfield = parentfield;
		new_child_doc.parenttype = doctype;
		new_doc[parentfield] = [new_child_doc];
		new_doc.project = frm.doc.name;

		frappe.ui.form.make_quick_entry(doctype, null, null, new_doc);
	});
}

let touchTimeout;
async function insertCarousel(frm) {
	frappe.require('glider.bundle.js', () => {
		setTimeout(() => {
			frappe.db.get_list("File", {
				filters: [
					['attached_to_name', 'in', frm.doc.name],
					['attached_to_doctype', '=', "Project"]
				],
				fields: ["file_url", "file_type"],
				limit: 10
			}).then((attachments) => {
				const tracker = document.querySelector('.glider-track')
				const container = document.querySelector('.glider-contain')
				const gliderEl = document.querySelector('.glider')

				if (!gliderEl) return null

				const glider = new Glider(gliderEl, {
					slidesToShow: 1,
					draggable: true,
					dots: '.dots',
					arrows: {
						prev: '.glider-prev',
						next: '.glider-next'
					},
					responsive: [
						{
							breakpoint: 600,
							settings: {
								slidesToShow: 2,
								slidesToScroll: 2,
								duration: 0.25
							}
						}, {
							breakpoint: 1024,
							settings: {
								slidesToShow: 5,
								slidesToScroll: 5,
								duration: 0.25
							}
						}
					]
				})

				//remove all items
				if (tracker && glider) {
					for (let index = 0; index < tracker.childElementCount; index++) {
						glider.removeItem(index)
					}
				}

				if (attachments && attachments.length > 0 && glider) {
					container.style = 'height: auto;overflow:hidden;'

					for (const attachment of attachments) {
						const el = createAttachmentElement(attachment)
						if (el) {
							setListeners(el, attachment)
							glider.addItem(el)
						}
					}

				} else {
					container.style = 'height: 0;overflow:hidden;'
				}
			})
		}, 3000)// if this time is less than 3 sec it'll be render a wrong carousel
	})
}

function setListeners(el, attachment) {
	let element = el

	if (attachment.file_type === "MOV" || attachment.file_type === "MP4") return null
	if (attachment.file_type === 'PDF' || attachment.file_url === 'TXT') {
		element = el.querySelector('#touch-overlay')
	}
	element.addEventListener('touchstart', (e) => handleTouchStart(e, attachment))
	element.addEventListener('touchend', handleTouchEnd)

}

function createAttachmentElement(attachment) {
	let el;

	switch (attachment.file_type) {
		case "PDF":
		case "TXT":
			el = document.createElement('div')
			el.style = `width: 100%;overflow: hidden; position: relative;`
			el.innerHTML = `<iframe src="${attachment.file_url}" frameborder="0" class="glider-iframe"></iframe> <div id="touch-overlay"></div>`
			break;
		case "MOV":
		case "MP4":
			el = document.createElement('video')
			el.className = 'video-container'
			el.setAttribute('controls', 'true')
			el.setAttribute('src', attachment.file_url)
			break;
		default:
			el = document.createElement('img')
			el.setAttribute('src', attachment.file_url)
	}

	return el
}


function handleTouchStart(e, attachment) {
	touchTimeout = setTimeout(() => {
		const attachmentContainer = document.querySelector('#selected-attachment')
		const el = createAttachmentElement(attachment)
		attachmentContainer.addEventListener('touchend', handleTouchEnd)
		attachmentContainer.appendChild(el)
		attachmentContainer.removeAttribute('hidden')
	}, 1000)
}

function handleTouchEnd(e) {
	clearTimeout(touchTimeout)
	const attachmentContainer = document.querySelector('#selected-attachment')
	if (attachmentContainer) {
		attachmentContainer.innerHTML = ``
		attachmentContainer.setAttribute('hidden', "true")
	}
}

async function insertVinSearchButton(frm) {
	const container = document.querySelector('div[data-fieldname="vin"] .form-group .clearfix');

	if (!container || document.getElementById('vinSearch')) {
		return;
	}

	const button = document.createElement('button');
	button.id = 'vinSearch';
	button.style = 'border:none;background:black;padding:2px;color:white;border-radius:5px;position:relative;'

	const tooltip = document.createElement('span');
	tooltip.textContent = "Vin Search";
	tooltip.style = 'font-size:12px;background:#171717;color:white;padding:4px;border-radius:4px;opacity:0;transition:opacity 0.3s;position:absolute;margin-left:4px;'

	const spinner = document.createElement('div')
	spinner.setAttribute('hidden', 'true')
	spinner.classList = 'vin-search-spinner'

	const iconSpan = document.createElement('span');
	iconSpan.innerHTML = `
	<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><g fill="none" fill-rule="evenodd">
		<path d="m12.593 23.258l-.011.002l-.071.035l-.02.004l-.014-.004l-.071-.035q-.016-.005-.024.005l-.004.01l-.017.428l.005.02l.01.013l.104.074l.015.004l.012-.004l.104-.074l.012-.016l.004-.017l-.017-.427q-.004-.016-.017-.018m.265-.113l-.013.002l-.185.093l-.01.01l-.003.011l.018.43l.005.012l.008.007l.201.093q.019.005.029-.008l.004-.014l-.034-.614q-.005-.018-.02-.022m-.715.002a.02.02 0 0 0-.027.006l-.006.014l-.034.614q.001.018.017.024l.015-.002l.201-.093l.01-.008l.004-.011l.017-.43l-.003-.012l-.01-.01z"/><path fill="currentColor" d="M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13M2 10.5a8.5 8.5 0 1 1 15.176 5.262l3.652 3.652a1 1 0 0 1-1.414 1.414l-3.652-3.652A8.5 8.5 0 0 1 2 10.5M9.5 7a1 1 0 0 1 1-1a4.5 4.5 0 0 1 4.5 4.5a1 1 0 1 1-2 0A2.5 2.5 0 0 0 10.5 8a1 1 0 0 1-1-1"/></g>
	</svg>
	`;

	button.addEventListener('mouseover', () => {
		tooltip.style.visibility = 'visible';
		tooltip.style.opacity = '1';
	});

	button.addEventListener('mouseout', () => {
		tooltip.style.visibility = 'hidden';
		tooltip.style.opacity = '0';
	});

	const setLoading = (loading) => {
		[button, cameraButton].forEach(b => b && (loading ? b.setAttribute('hidden', 'true') : b.removeAttribute('hidden')));
		loading ? spinner.removeAttribute('hidden') : spinner.setAttribute('hidden', 'true');
	};

	button.addEventListener('click', async function () {
		setLoading(true);
		try {
			await fetchAndPopulateVinData(frm, frm.doc.vin);
		} finally {
			setLoading(false);
		}
	});

	button.appendChild(iconSpan);
	container.appendChild(button);
	container.appendChild(tooltip);
	container.appendChild(spinner);

	const cameraButton = insertVinCameraButton(frm, container, setLoading);
}

async function fetchAndPopulateVinData(frm, vin) {
	if (!vin) return;

	const { vin_search_url } = await frappe.db.get_doc('Vin Search');

	const data = await fetch(`${vin_search_url}/${vin}`).then(response => response.json()).catch(error => {
		frappe.throw(__('Error', error));
	});

	if (data.errors) {
		frappe.show_alert({
			message: __(`${data.errors}`),
			indicator: 'red'
		}, 5);

		if (!data.vehicle_identification_no) return;
	}

	const partsObject = {};
	data.parts?.forEach(part => {
		partsObject[part.name] = part.partNumber;
	});

	await frm.set_value({
		vin: data.vehicle_identification_no,
		model: data.model_description,
		model_year: data.year,
		brand: data.make,
		engine_liters: data.engine_liters,
		engine_code: data.engine_code,
		dsg_model: data.dsg_family || (data.dsg ? data.dsg[0] : ''),
		dsg_code: data.dsg_code,
		ecu_number: data.ecu_code,
		sales_type: data.sales_type,
		date_of_production: data.date_of_production,
		axle_drive: data.axle_drive,
		equipment: data.equipment,
		roof_color: data.roof_color,
		exterior_color_paint_code: data.exterior_color_paint_code,
		model_description: data.model_description,
		gearbox_code: data.gearbox_code,
		dsg_family: data.dsg_family,
		transmission_code: data.transmission_code ?? "",

		dsg_gearbox: partsObject["gearbox"] ?? partsObject["speed dual clutch gearbox"] ?? "",
		mechatronic: partsObject["mechatronic"] ?? partsObject["mechatronic with software"] ?? "",
		flywheel: partsObject["flywheel"] ?? "",
		clutch: partsObject["clutch"] ?? partsObject["repair set for multi-coupling"] ?? "",
	});

	await frm.save();
}

function arrayBufferToBase64(buffer) {
	const bytes = new Uint8Array(buffer);
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

async function compressImageToArrayBuffer(file, { maxDimension = 1920, quality = 0.8 } = {}) {
	const bitmap = await createImageBitmap(file);
	const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
	const width = Math.round(bitmap.width * scale);
	const height = Math.round(bitmap.height * scale);

	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
	bitmap.close?.();

	const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
	return blob.arrayBuffer();
}

function insertVinCameraButton(frm, container, setLoading) {
	if (document.getElementById('vinCamera')) return null;

	const cameraButton = document.createElement('button');
	cameraButton.id = 'vinCamera';
	cameraButton.style = 'border:none;background:black;padding:2px;color:white;border-radius:5px;position:relative;margin-left:4px;';
	cameraButton.title = 'Scan VIN from photo';

	cameraButton.innerHTML = `
	<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
		<circle cx="12" cy="13" r="4"/>
	</svg>`;

	const fileInput = document.createElement('input');
	fileInput.type = 'file';
	fileInput.accept = 'image/*';
	fileInput.capture = 'environment';
	fileInput.style = 'display:none;';

	fileInput.addEventListener('change', async function () {
		const file = fileInput.files[0];
		if (!file) return;

		setLoading(true);
		try {
			// The ERP server checks permissions and forwards the photo to AWS signed (CHATBOT-1472).
			const binaryData = await compressImageToArrayBuffer(file);
			const r = await frappe.call({
				method: 'erpnext.projects.vin_image.recognize_vin_image',
				args: { image: arrayBufferToBase64(binaryData) }
			});
			const data = r.message || {};

			if (!data.vin) {
				frappe.show_alert({ message: __('Could not detect a VIN in the image'), indicator: 'red' }, 5);
				return;
			}

			frappe.show_alert({ message: __('VIN detected: ') + data.vin, indicator: 'green' }, 4);

			await fetchAndPopulateVinData(frm, data.vin);
		} catch (err) {
			frappe.show_alert({ message: __('Image recognition failed: ') + (err.message || __('see the message above')), indicator: 'red' }, 5);
		} finally {
			setLoading(false);
			fileInput.value = '';
		}
	});

	cameraButton.addEventListener('click', () => fileInput.click());

	container.appendChild(cameraButton);
	container.appendChild(fileInput);

	return cameraButton;
}

function showSentMessageAfterRemoteDiagnoseDialog(project_name) {
	const dialog = new frappe.ui.Dialog({
		title: 'Remote Diagnose Completed',
		fields: [
			{
				fieldtype: 'HTML',
				options: `<p>Would you like to send the customer an invitation to schedule an appointment with our workshop?</p> `
			},
		],
		primary_action_label: 'Yes',
		primary_action: async function () {
			const { aws_url } = await frappe.db.get_doc("Whatsapp Config")
			await frappe.call({
				method: 'frappe.desk.doctype.kanban_board.kanban_board.call_send_whatsapp_message',
				args: { aws_url: aws_url, project_name: project_name }
			})
			dialog.hide();
		},
		secondary_action_label: 'No',
		secondary_action: function () {
			dialog.hide();
		}
	});

	dialog.show();
}
function showMessageNotAllowedUpdateStatus() {
	frappe.msgprint({
		title: "Not Allowed",
		message: "You are not allowed to update the status of this project.",
		indicator: "red",
		alert: true
	});
}
async function insertResendPaymentLink(frm) {
	if (["Quality check approved"].includes(frm.doc.status)) {
		frm.add_custom_button(__('Resend Payment Link'), () => {
			var d = new frappe.ui.Dialog({
				title: __("The message and payment Link will be sent to the client"),
				fields: [],
				primary_action_label: __("Send"),
				primary_action: async function () {
					// The ERP server checks the user's permission and signs the call to AWS; the AWS route
					// refuses unsigned requests (CHATBOT-1450).
					frappe.call({
						method: 'erpnext.projects.doctype.project.project.resend_payment_link',
						args: { name: frm.doc.name },
						freeze: true,
					})
						.then(() => {
							frappe.show_alert({
								message: __('Message sent successfully'),
								indicator: 'green'
							}, 10);
						})
						.catch((error) => {
							frappe.show_alert({
								message: __('An error occurred while sending the message'),
								indicator: 'red'
							}, 10);
							console.error('Error:', error);
						});

					d.hide();
				},
				secondary_action_label: __("Cancel"),
				secondary_action: function () {
					d.hide();
				}
			});

			d.show();
		});
	}
}

async function onClick(frm, spinner, field, lang, fieldType = 'diagnose_result') {
	const flags = field.getElementsByClassName('flag')

	for (const flag of flags) {
		flag.setAttribute('hidden', 'true')
	}
	spinner.removeAttribute('hidden')

	// The ERP server checks the user's permission on the Project and signs the call to AWS; the AWS
	// route refuses unsigned requests (CHATBOT-1450).
	let response = {};
	try {
		const r = await frappe.call({
			method: 'frappe.integrations.tvs_aws.translate_field',
			args: {
				project_name: frm.docname,
				language: lang,
				content: frm.doc[fieldType],
				field_name: fieldType
			}
		});
		response = (r && r.message) || {};
	} catch (error) {
		console.error('Translation failed:', error);
	}

	spinner.setAttribute('hidden', 'true')

	for (const flag of flags) {
		flag.removeAttribute('hidden')
	}

	if (!response.translation) {
		frappe.show_alert({
			message: __(response.message),
			indicator: 'red'
		}, 5);
		return
	}

	let translation = null;

	translation = field.querySelector('#translation-container') || document.createElement('div')
	translation.id = 'translation-container'

	translation.style = 'background:#f3f3f3;padding:12px 15px;height:300px;overflow:scroll;font-size:13px;margin-bottom:1rem;'
	translation.innerHTML = response.translation

	field.appendChild(translation)
}

async function insertUpdateQueuePositionButton(frm) {
	const { aws_url } = await frappe.db.get_doc('Queue Settings')
	if (!aws_url) return

	// The ERP server checks the user's permission on the Project and signs the call to the
	// AWS queue routes, which refuse unsigned requests (CHATBOT-1471).
	const getSelect = (project_name) => {
		return frappe.call({
			method: 'erpnext.projects.doctype.project.project.get_queue_select',
			args: { name: project_name }
		}).then((r) => r.message);
	};

	const setPosition = (data) => {
		return frappe.call({
			method: 'erpnext.projects.doctype.project.project.set_queue_position',
			args: data
		});
	}

	const option = $('.form-page select[data-fieldname="status"]')
		.find('option[value="In queue"]')

	const { doc } = frm;
	const cardName = $('.frappe-list .kanban-card-title.ellipsis');
	cardName.html(cardName.html() + doc.model != "" ? " " + doc.model : "");

	const isWorkshopViewer = await erpnext.utils.isWorkshopViewer(this.frm);
	const isMechanic = await erpnext.utils.isMechanic(this.frm);
	const isJuniorMechanic = await erpnext.utils.isJuniorMechanic(this.frm);
	frm.set_df_property("queue_position", "read_only", frm.is_new() ? 0 : 1);
	if (!frm.is_new() && doc.status === 'In queue' && !isWorkshopViewer && !isMechanic && !isJuniorMechanic) {
		frm.add_custom_button('Change queue position', async () => {
			const select = await getSelect(doc.name)
			if (!select) {
				frappe.show_alert({ message: __('The queue positions could not be loaded.'), indicator: 'red' }, 5);
				return;
			}

			let d = new frappe.ui.Dialog({
				title: 'Enter the new position.',
				fields: [
					{
						label: 'New position',
						fieldname: 'new_position',
						options: select.options,
						fieldtype: 'Select',
						default: select.current.toString()
					},
				],
				size: 'small', // small, large, extra-large
				primary_action_label: 'Submit',
				primary_action(values) {
					setPosition({
						name: doc.name,
						...values
					}).then(() => {
						frappe.show_alert({
							message: __('Position updated successfuly'),
							indicator: 'green'
						}, 5);
					})
					d.hide();
				},
			});
			d.show();
		}, null, false);
	}

	getSelect(doc.name).then((data) => {
		if (!data) return
		frm.set_df_property('queue_position', 'options', data.options)
		// Only write when the position actually changed. Compared as strings because
		// the queue service returns `current` as a number while the stored Select
		// value is a string, so a strict set_value would mark the form dirty on every
		// load and persist queue_position on unrelated saves — which made the queue
		// backend fire "position updated" even when only e.g. internal notes changed.
		if (cstr(frm.doc.queue_position) !== cstr(data.current)) {
			frm.set_value('queue_position', data.current)
		}
	})
}

async function insertLoanCarButton(frm) {
	const loan_car = await frappe.db.get_list('Loan car', { filters: [['project', '=', frm.docname]], fields: ["name", "creation"], order_by: 'creation DESC' })

	if (!loan_car?.length) return

	frm.add_custom_button('View Loan Car Details', async () => {
		frappe.open_in_new_tab = true
		frappe.set_route('Form', 'Loan car', loan_car[0].name)
	})
}

function viewCustomerDetails(frm) {
	frm.add_custom_button(__("View Customer Details"), async () => {
		const customer = await frappe.db.get_doc('Customer', frm.doc.customer);

		const linked_contacts_and_addresses = await frappe.db.get_list("Address", {
			filters: [
				["disabled", "=", 0],
				["address_type", "in", ["Billing", "Shipping"]],
				["Dynamic Link", "link_doctype", "=", "Customer"],
				["Dynamic Link", "link_name", "=", `${frm.doc.customer}`],
				["Dynamic Link", "parenttype", "=", "Address"]
			],
			fields: ["name", "address_line1", "address_line2", "country", "city", "pincode", "state", "address_type"]
		});

		// Primer Billing y Shipping
		let billingAddress = null;
		let shippingAddress = null;
		for (let address of linked_contacts_and_addresses) {
			if (address.address_type === 'Billing' && !billingAddress) billingAddress = address;
			else if (address.address_type === 'Shipping' && !shippingAddress) shippingAddress = address;
			if (billingAddress && shippingAddress) break;
		}

		// Utilidades de UI
		const escapeHtml = (val) => {
			if (val === null || val === undefined) return '—';
			if (frappe.utils && frappe.utils.escape_html) return frappe.utils.escape_html(String(val));
			return String(val)
				.replace(/&/g, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;')
				.replace(/"/g, '&quot;')
				.replace(/'/g, '&#039;');
		};

		const phoneRaw = customer.phone || customer.phone_number || customer.mobile_no;
		const phone = phoneRaw ? `<a href="tel:${escapeHtml(phoneRaw)}">${escapeHtml(phoneRaw)}</a>` : '—';
		const email = customer.email_id ? `<a href="mailto:${escapeHtml(customer.email_id)}">${escapeHtml(customer.email_id)}</a>` : '—';

		const addrBlock = (label, a) => a ? `
      <div class="cc-addr">
        <div class="cc-badge">${escapeHtml(label)}</div>
        <div class="cc-addr-lines">
          ${escapeHtml(a.address_line1)}${a.address_line2 ? `<br>${escapeHtml(a.address_line2)}` : ''}
          ${[a.city, a.state, a.pincode].some(Boolean) ? `<br>${[a.city, a.state, a.pincode].filter(Boolean).map(escapeHtml).join(', ')}` : ''}
          ${a.country ? `<br>${escapeHtml(a.country)}` : ''}
        </div>
      </div>` : '';

		const card = (title, inner) => `
      <div class="cc-card">
        <div class="cc-card-title">${escapeHtml(title)}</div>
        ${inner}
      </div>`;

		const html = `
      <style>
        .cc-wrap { font-size: 13px; line-height: 1.45; }
        .cc-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
        .cc-title { font-weight: 600; font-size: 16px; }
        .cc-meta { color: #6b7280; font-size: 12px; }
        .cc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .cc-card { border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px; background: #fff; }
        .cc-card-title { font-weight: 600; margin-bottom: 8px; font-size: 13px; }
        .cc-kv { display: flex; align-items: center; margin: 6px 0; }
        .cc-kv label { width: 110px; color: #6b7280; }
        .cc-kv .val { flex: 1; }
        .cc-addr { border: 1px dashed #e5e7eb; border-radius: 8px; padding: 10px; margin-top: 8px; }
        .cc-badge { display: inline-block; font-size: 11px; padding: 2px 6px; border-radius: 999px; background: #f3f4f6; color: #374151; margin-bottom: 6px; }
        .cc-footer { margin-top: 12px; color: #6b7280; font-size: 12px; }
        @media (max-width: 768px) {
          .cc-grid { grid-template-columns: 1fr; }
          .cc-kv label { width: 90px; }
        }
      </style>

      <div class="cc-wrap">
        <div class="cc-header">
          <div class="cc-title">${escapeHtml(customer.customer_name || customer.name || __('Customer'))}</div>
          <div class="cc-meta"><a href="/app/customer/${encodeURIComponent(customer.name)}">${__('Open customer card')}</a></div>
        </div>

        <div class="cc-grid">
          ${card(__('Contact'), `
            <div class="cc-kv"><label>${__('Phone')}</label><div class="val">${phone}</div></div>
            <div class="cc-kv"><label>${__('Email')}</label><div class="val">${email}</div></div>
            <div class="cc-kv"><label>${__('VAT')}</label><div class="val">${escapeHtml(customer.tax_id || '—')}</div></div>
            <div class="cc-kv"><label>${__('Tax Category')}</label><div class="val">${escapeHtml(customer.tax_category || '—')}</div></div>
          `)}

          ${card(__('Addresses'), `
            ${addrBlock(__('Billing'), billingAddress)}
            ${addrBlock(__('Shipping'), shippingAddress)}
            ${!billingAddress && !shippingAddress ? `<div class="cc-kv" style="margin:4px 0;color:#6b7280;">— ${__('There are no addresses linked')}</div>` : ''}
          `)}
        </div>

        <div class="cc-footer">
          ${__('Last update')}: ${frappe.datetime.str_to_user(customer.modified || customer.creation)}
        </div>
      </div>
    `;

		const d = new frappe.ui.Dialog({
			title: __('Customer Information'),
			fields: [{ fieldtype: 'HTML', fieldname: 'preview' }],
			size: 'large',
			primary_action_label: __('Cerrar'),
			primary_action: () => d.hide()
		});

		d.show();
		d.get_field('preview').$wrapper.html(html);
	});
}


// Checklist doctypes linked to a Project via the `project` field. Labels are
// translated at render time (not here) so the right translation dictionary is in
// place when the dialog is built.
const PROJECT_CHECKLIST_DOCTYPES = [
	"Arrival Checklist",
	"Job Checklist",
	"Quality Control Checklist",
	"DSG Oil Change Checklist",
];

// Data fields that can hold free text and must NOT be counted as Yes/No/N/A
// answers (they exist on the Quality Control and DSG checklists).
const CHECKLIST_NON_ANSWER_FIELDS = new Set(["vehicle_model", "licence_plate", "mileage"]);

// Header/attachment fields rendered separately from the field grid, plus
// layout-only fieldtypes that hold no data.
const CHECKLIST_HEADER_FIELDS = new Set([
	"project",
	"check_date",
	"checked_by",
	"vehicle_model",
	"licence_plate",
	"mileage",
	"notes",
	"photos",
	"attachments",
]);
// "Table" deliberately excluded (PCD-1): it used to sit in this set and
// caused renderChecklistFields to silently skip every Table field,
// including Checklist Item child tables -- the exact regression PCD-1
// exists to prevent. Table fields are now handled by their own branch in
// renderChecklistFields, gated on options === "Checklist Item" so unrelated
// Table fields (photos, attachments) are still skipped, just not via this set.
const CHECKLIST_LAYOUT_FIELDTYPES = new Set(["Section Break", "Column Break", "Tab Break", "HTML", "Button"]);

// Union of the two exclusion sets above (design [FIX-6]). The sets stay
// separate because they serve different purposes -- CHECKLIST_HEADER_FIELDS
// also drives renderChecklistFields' header skip, which is unrelated to
// counting -- but the counter must exclude both. This must be the UNION,
// never a swap: the sets are disjoint, and swapping would silently regress
// the vehicle_model/licence_plate/mileage guard.
const CHECKLIST_COUNT_EXCLUDED = new Set([...CHECKLIST_NON_ANSWER_FIELDS, ...CHECKLIST_HEADER_FIELDS]);

// Fieldnames of every Table field on `doctype` whose child doctype is
// Checklist Item. Reads the raw doctype meta (not a form instance -- unlike
// checklist_grid.js's checklistItemTables(frm), this dialog renders
// arbitrary checklist docs with no frm). Self-populates once slices 5/6
// convert a doctype's JSON: Table fields with options "Checklist Item"
// simply start appearing in meta.fields, no code change needed here.
function checklistItemTableFieldnames(doctype) {
	const meta = frappe.get_meta(doctype);
	const fields = (meta && meta.fields) || [];
	return fields.filter((f) => f.fieldtype === "Table" && f.options === "Checklist Item").map((f) => f.fieldname);
}

// Per-section note fields (checklist_grid.js's collapsible note strip) follow
// the `<table>_items` -> `<table>_notes` convention, so they are recognised by
// name rather than listed here -- adding a section to a checklist JSON must not
// require a matching edit in this file.
const CHECKLIST_NOTE_SUFFIX = "_notes";

function isChecklistNoteField(fieldname) {
	return typeof fieldname === "string" && fieldname.endsWith(CHECKLIST_NOTE_SUFFIX);
}

// Fieldnames of every per-section note field on `doctype`. Derived from meta
// for the same reason checklistItemTableFieldnames is: a new section
// self-populates, and a checklist that never gains one contributes nothing.
function checklistNoteFieldnames(doctype) {
	const meta = frappe.get_meta(doctype);
	const fields = (meta && meta.fields) || [];
	return fields.filter((f) => isChecklistNoteField(f.fieldname)).map((f) => f.fieldname);
}

// A field's own label off the doctype meta. The modal summarises the checklist
// form, so any heading it writes as a literal is a second source of truth that
// contradicts the form the day the JSON is relabelled -- which is exactly how
// this card kept printing "Notes" over a field the JSON calls "Pending Task".
function checklistFieldLabel(doctype, fieldname, fallback) {
	const meta = frappe.get_meta(doctype);
	const matches = ((meta && meta.fields) || []).filter((f) => f.fieldname === fieldname);
	return matches.length && matches[0].label ? __(matches[0].label) : fallback;
}

// Escapes a value for safe insertion into HTML. Returns an em dash for empties.
function cklEsc(value) {
	if (value === null || value === undefined) return "—";
	if (frappe.utils && frappe.utils.escape_html) return frappe.utils.escape_html(String(value));
	return String(value)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#039;");
}

// Only allow site-relative or http(s) URLs in links; blocks javascript: and
// other schemes that escape_html would not neutralize.
function cklSafeUrl(url) {
	return /^(https?:\/\/|\/)/i.test(String(url)) ? cklEsc(url) : "#";
}

const CHECKLIST_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"]);

// Returns the lowercased file extension from a URL, ignoring query/hash.
function cklFileExt(url) {
	const clean = String(url).split("?")[0].split("#")[0];
	const match = clean.match(/\.([a-z0-9]+)$/i);
	return match ? match[1].toLowerCase() : "";
}

// Renders a clickable attachment tile: an image thumbnail for images, or a typed
// file badge otherwise. The click is wired via delegation in showChecklistsDialog.
function renderChecklistAttachmentTile(url, label) {
	const ext = cklFileExt(url);
	const thumb = CHECKLIST_IMAGE_EXTS.has(ext)
		? `<img class="ckl-thumb-img" src="${cklSafeUrl(url)}" loading="lazy" alt="${cklEsc(label)}">`
		: `<div class="ckl-thumb-file">${ext ? cklEsc(ext.toUpperCase()) : __("FILE")}</div>`;
	return `<div class="ckl-attach" data-url="${cklEsc(url)}" data-title="${cklEsc(label)}" title="${cklEsc(label)}">
			${thumb}
			<div class="ckl-attach-label">${cklEsc(label)}</div>
		</div>`;
}

// Opens a preview dialog for an attachment: inline image or embedded PDF; other
// types open in a new tab.
function openChecklistAttachmentPreview(url, title) {
	const ext = cklFileExt(url);
	let inner;
	if (CHECKLIST_IMAGE_EXTS.has(ext)) {
		inner = `<img src="${cklSafeUrl(url)}" style="max-width:100%;max-height:78vh;display:block;margin:0 auto;border-radius:6px;">`;
	} else if (ext === "pdf") {
		inner = `<iframe src="${cklSafeUrl(url)}" style="width:100%;height:78vh;border:none;border-radius:6px;"></iframe>`;
	} else {
		window.open(url, "_blank", "noopener");
		return;
	}

	const preview = new frappe.ui.Dialog({
		title: title || __("Attachment"),
		fields: [{ fieldtype: "HTML", fieldname: "body" }],
		size: "extra-large",
		primary_action_label: __("Open in new tab"),
		primary_action: () => window.open(url, "_blank", "noopener"),
	});
	preview.show();
	preview.get_field("body").$wrapper.html(inner);
	preview.$wrapper.find(".modal-dialog").css({ "max-width": "90vw", width: "90vw" });
}

// Opens the most recently modified existing checklist of this doctype for the
// current project instead of creating a duplicate. Creates a new one only if
// none exist yet. This is a UI-only guard — no server-side validate() or
// unique constraint is added, since production may already contain duplicates
// and a hard rule would break saves on those existing rows.
async function openOrCreateChecklist(doctype, frm) {
	try {
		const existing = await frappe.db.get_list(doctype, {
			filters: { project: frm.doc.name },
			fields: ["name"],
			order_by: "modified desc",
			limit: 1,
		});
		if (existing.length) {
			frappe.set_route("Form", doctype, existing[0].name);
			return;
		}
	} catch (error) {
		// Lookup failed — don't leave the button dead, fall back to creating a
		// new doc, but surface the failure instead of swallowing it.
		console.error(`Error checking for existing ${doctype}`, error);
	}
	frappe.new_doc(doctype, { project: frm.doc.name });
}

// Adds a "View Checklists" button that opens a read-only detail view of every
// checklist created against the current Project.
function insertViewChecklistsButton(frm) {
	frm.add_custom_button(
		__("View Checklists"),
		async () => {
			frappe.dom.freeze(__("Loading checklists..."));
			try {
				// Load doctype metadata first so we can render field labels and sections.
				await Promise.all(
					PROJECT_CHECKLIST_DOCTYPES.map(
						(doctype) => new Promise((resolve) => frappe.model.with_doctype(doctype, resolve))
					)
				);

				const groups = await Promise.all(
					PROJECT_CHECKLIST_DOCTYPES.map(async (doctype) => {
						const docs = await frappe.db.get_list(doctype, {
							filters: { project: frm.doc.name },
							fields: ["*"],
							order_by: "modified desc",
							limit: 0,
						});
						if (docs.length) await hydrateChecklistDocs(doctype, docs);
						return { doctype, docs };
					})
				);
				showChecklistsDialog(frm, groups);
			} catch (error) {
				console.error("Error loading checklists", error);
				frappe.msgprint({
					title: __("Error"),
					indicator: "red",
					message: __("Could not load the checklists for this project."),
				});
			} finally {
				frappe.dom.unfreeze();
			}
		}
	);
}

// Child-table file fields (photos, attachments) are not returned by get_list on
// the parent. Querying the child DocTypes directly is blocked because they are
// `istable`, so fetch each checklist's full document (child rows come embedded)
// and stash the files on each doc as __photos / __files for the card renderer.
//
// Photos are kept as {url, zone} objects rather than a bare url list: a photo
// is filed against a part of the car (Checklist Photo.zone, set by the vehicle
// diagram on the checklist form), and flattening that away here would destroy
// the attribution before the renderer ever sees it -- no later stage could
// recover it. Attachments have no zone, so they stay a plain url list.
// Named "hydrate" rather than "attach" (task 4.6): the earlier name
// collided with the unrelated "Attach"/"Attach Image" fieldtype vocabulary
// used elsewhere in this file (renderChecklistFieldRow, renderChecklistAttachmentTile).
async function hydrateChecklistDocs(doctype, docs) {
	const checklistTableFieldnames = checklistItemTableFieldnames(doctype);
	await Promise.all(
		docs.map(async (doc) => {
			try {
				const full = await frappe.db.get_doc(doctype, doc.name);
				checklistTableFieldnames.forEach((fieldname) => {
					doc[fieldname] = full[fieldname] || [];
				});
				doc.__photos = (full.photos || [])
					.filter((row) => row.image)
					.map((row) => ({ url: row.image, zone: row.zone }));
				doc.__files = (full.attachments || []).map((row) => row.file).filter(Boolean);
			} catch (error) {
				// Resetting every table to [] makes the card render "No
				// checklist rows" -- byte for byte what a genuinely blank
				// checklist looks like. A service advisor reading that has no
				// way to tell the fetch failed and the answers do exist, so
				// the card is told to say so instead of quietly showing less
				// data than there is.
				console.error(`Could not load checklist ${doctype} ${doc.name}`, error);
				doc.__loadFailed = true;
				checklistTableFieldnames.forEach((fieldname) => {
					doc[fieldname] = [];
				});
				doc.__photos = [];
				doc.__files = [];
			}
		})
	);
}

// Counts Yes / No / N/A answers across a checklist document. Delegates the
// actual summing to the node-tested erpnext.checklist_pure.countChecklistAnswers
// (PCD-1, task 4.5) instead of an ad hoc per-key loop, so both the flat
// Select shape (unconverted doctypes) and the Checklist Item child-table
// shape (converted doctypes) are covered by the same, node-verified logic.
// checklist_pure.js is guaranteed loaded before this call runs: it is only
// ever invoked from within a click handler (insertViewChecklistsButton),
// long after the full doctype_js bundle -- which includes
// public/js/checklist_pure.js on "Project" -- has finished evaluating.
function summarizeChecklistAnswers(doctype, doc) {
	// The per-section notes join the excluded set for exactly the reason the
	// document-level `notes` field already sits in CHECKLIST_HEADER_FIELDS:
	// countChecklistAnswers walks every top-level key and treats a value of
	// exactly "No" as an answer, so a mechanic whose whole note reads "No"
	// would inflate that checklist's ✗ chip. Unioned per call rather than
	// baked into the module-level CHECKLIST_COUNT_EXCLUDED because the note
	// fieldnames are per-doctype and read from meta.
	const excluded = new Set([...CHECKLIST_COUNT_EXCLUDED, ...checklistNoteFieldnames(doctype)]);
	return erpnext.checklist_pure.countChecklistAnswers(doc, checklistItemTableFieldnames(doctype), excluded);
}

// Renders a single field as a label/value row, color-coding Yes/No/N/A answers
// and turning attachment fields into links.
function renderChecklistFieldRow(field, value) {
	let valHtml;
	if (field.fieldtype === "Attach" || field.fieldtype === "Attach Image") {
		valHtml = value
			? `<span class="ckl-val ckl-attach-link" data-url="${cklEsc(value)}" data-title="${cklEsc(field.label || "")}">${__("View")}</span>`
			: `<span class="ckl-val ckl-muted">—</span>`;
	} else if (value === "Yes") {
		valHtml = `<span class="ckl-val ckl-pill ckl-pill-yes">${__("Yes")}</span>`;
	} else if (value === "No") {
		valHtml = `<span class="ckl-val ckl-pill ckl-pill-no">${__("No")}</span>`;
	} else if (value === "N/A") {
		valHtml = `<span class="ckl-val ckl-pill ckl-pill-na">N/A</span>`;
	} else if (value === null || value === undefined || value === "") {
		valHtml = `<span class="ckl-val ckl-muted">—</span>`;
	} else {
		valHtml = `<span class="ckl-val">${cklEsc(value)}</span>`;
	}
	return `<div class="ckl-field"><span class="ckl-field-label">${cklEsc(field.label || field.fieldname)}</span>${valHtml}</div>`;
}

// Maps a Checklist Item row's mutually-exclusive yes/no/na Check flags
// (CIG-2) to the same "Yes"/"No"/"N/A" vocabulary the flat Select fields
// use, or null when the row is unanswered (all three flags 0 -- a valid
// terminal state, not an intermediate one, per the settled answers-optional
// decision).
function checklistItemAnswer(row) {
	if (row.yes) return "Yes";
	if (row.no) return "No";
	if (row.na) return "N/A";
	return null;
}

// Renders a single Checklist Item child-table row: its description as the
// label, its answer as a colored pill (same styling renderChecklistFieldRow
// uses for flat Select answers), and who_did_it displayed beside the answer
// (PCD-1 task 4.7). A dedicated renderer rather than reusing
// renderChecklistFieldRow directly: that function's `field`/`value`
// parameters model a doctype fieldmeta + a scalar, not a child-table row
// with its own extra who_did_it attribution.
function renderChecklistItemRow(row) {
	const value = checklistItemAnswer(row);
	const checked = `<span class="ckl-item-check">✓</span>`;
	const empty = `<span class="ckl-muted">—</span>`;

	return `
		<div class="ckl-item-row">
			<div class="ckl-item-desc">${cklEsc(row.description)}</div>
			<div class="ckl-item-answer">${value === "Yes" ? checked : empty}</div>
			<div class="ckl-item-answer">${value === "No" ? checked : empty}</div>
			<div class="ckl-item-answer">${value === "N/A" ? checked : empty}</div>
			<div class="ckl-item-who">${row.who_did_it ? cklEsc(row.who_did_it) : "—"}</div>
		</div>`;
}

function renderChecklistItemGrid(rows) {
	if (!rows.length) return `<div class="ckl-empty">— ${__("No checklist rows")}</div>`;
	return `
		<div class="ckl-item-grid">
			<div class="ckl-item-head">${__("Description")}</div>
			<div class="ckl-item-head ckl-item-answer">${__("Yes")}</div>
			<div class="ckl-item-head ckl-item-answer">${__("No")}</div>
			<div class="ckl-item-head ckl-item-answer">N/A</div>
			<div class="ckl-item-head">${__("Who Did It")}</div>
			${rows.map(renderChecklistItemRow).join("")}
		</div>`;
}

// A section note is free text a mechanic typed, often several lines. Routed
// through renderChecklistFieldRow it lands in `.ckl-val`, which the dialog
// stylesheet gives `white-space: nowrap; text-align: right` -- correct for a
// Yes/No pill or a date, and wrong here: the note renders as one unwrapped
// line that runs off the card, so the modal shows the note without showing
// all of it. Notes get the same pre-wrap block the document-level note uses.
// The alert marker is not decoration. Everything else on this card is a tick
// in a fixed grid; a section note is the one place a mechanic wrote something
// nobody asked for, which makes it the most important thing on the card and
// the easiest to skim past in a wall of ✓. It is red for the same reason the
// answer sheet's strip is (checklist_grid.js's .tvs-ckl-note-alert) -- the two
// views must not disagree about what "this section has a note" looks like.
function renderChecklistNoteRow(field, value) {
	const label = __(field.label || field.fieldname);
	const alert = `<span class="ckl-note-alert" role="img" aria-label="${cklEsc(__("Has a note"))}">!</span>`;
	return `<div class="ckl-subsection ckl-subsection-note">${alert}${cklEsc(label)}</div><div class="ckl-notes ckl-notes-flagged">${cklEsc(value)}</div>`;
}

function renderChecklistSectionRows(rows) {
	const parts = [];
	let fieldRows = [];
	const flushFieldRows = () => {
		if (!fieldRows.length) return;
		parts.push(
			`<div class="ckl-fields">${fieldRows.map((r) => renderChecklistFieldRow(r.field, r.value)).join("")}</div>`
		);
		fieldRows = [];
	};

	rows.forEach((row) => {
		if (row.kind === "checklistItemTable") {
			flushFieldRows();
			parts.push(renderChecklistItemGrid(row.rows));
		} else if (row.kind === "note") {
			// Flushed first so the note lands under its section's answer grid
			// rather than inside the two-column .ckl-fields layout.
			flushFieldRows();
			parts.push(renderChecklistNoteRow(row.field, row.value));
		} else {
			fieldRows.push(row);
		}
	});
	flushFieldRows();
	return parts.join("");
}

// Walks the doctype meta to render every data field grouped under its section,
// so new fields appear automatically without code changes here.
//
// Dual-shape by design (design Decision 5, PCD-1): a doctype may still be
// entirely flat Select fields (unconverted, slice 4 does not convert any
// JSON), entirely Table(Checklist Item) fields (converted in a later
// slice), or briefly mixed mid-migration. Both the flat-field branch and the
// Table(Checklist Item) branch below always run unconditionally -- no
// version flag -- so this function renders either shape, or both, without
// change once slices 5/6 land.
function renderChecklistFields(doctype, doc) {
	const meta = frappe.get_meta(doctype);
	const fields = (meta && meta.fields) || [];
	const sections = [];
	let current = { title: null, rows: [] };

	for (const field of fields) {
		if (field.fieldtype === "Section Break") {
			if (current.rows.length) sections.push(current);
			current = { title: field.label || null, rows: [] };
			continue;
		}
		if (field.fieldtype === "Table") {
			// Checklist Item tables (post-conversion doctypes) render their
			// rows into the current section. Other Table fields (photos,
			// attachments) are rendered separately by renderChecklistCard
			// and must be skipped here, not fall through to the generic
			// field-row branch below (which expects a scalar value).
			if (field.options === "Checklist Item") {
				current.rows.push({ kind: "checklistItemTable", rows: doc[field.fieldname] || [] });
			}
			continue;
		}
		if (CHECKLIST_LAYOUT_FIELDTYPES.has(field.fieldtype)) continue;
		if (CHECKLIST_HEADER_FIELDS.has(field.fieldname)) continue;
		if (isChecklistNoteField(field.fieldname)) {
			// A section note is worth rendering only when it says something.
			// Printed unconditionally it adds "Notes —" under every section,
			// which on the DSG checklist is 4 empty rows of noise in a modal
			// whose entire job is a quick scan.
			if (doc[field.fieldname]) {
				current.rows.push({ kind: "note", field, value: doc[field.fieldname] });
			}
			continue;
		}
		current.rows.push({ kind: "field", field, value: doc[field.fieldname] });
	}
	if (current.rows.length) sections.push(current);

	return sections
		.map((section) => {
			const title = section.title
				? `<div class="ckl-subsection">${cklEsc(section.title)}</div>`
				: "";
			return `${title}${renderChecklistSectionRows(section.rows)}`;
		})
		.join("");
}

function renderChecklistCard(doctype, doc) {
	const { yes, no, na } = summarizeChecklistAnswers(doctype, doc);
	const route = `/app/${frappe.router.slug(doctype)}/${encodeURIComponent(doc.name)}`;
	const date = doc.check_date ? frappe.datetime.str_to_user(doc.check_date) : "—";
	const checkedBy = doc.checked_by || "—";

	const tiles = [];
	// Photos are labelled with the part of the car they document and ordered
	// by where that part sits on the vehicle diagram, so shots of the same
	// panel land next to each other however they were uploaded. "Photo 1 /
	// Photo 2 / Photo 3" -- what this used to print -- tells a service
	// advisor scanning the modal nothing at all.
	//
	// The label comes from erpnext.checklist_zones (wired to Project via
	// doctype_js) rather than a local map: the dialog and the checklist form
	// must never disagree about what a zone is called. Sorted on a copy --
	// __photos belongs to the doc, and sorting in place would reorder it for
	// every later render.
	const photos = (doc.__photos || [])
		.slice()
		.sort((a, b) => erpnext.checklist_zones.rank(a.zone) - erpnext.checklist_zones.rank(b.zone));
	photos.forEach((photo) =>
		tiles.push(renderChecklistAttachmentTile(photo.url, erpnext.checklist_zones.label(photo.zone)))
	);
	(doc.__files || []).forEach((url, i) =>
		tiles.push(renderChecklistAttachmentTile(url, doc.__files.length > 1 ? __("File {0}", [i + 1]) : __("File")))
	);
	const attachBlock = tiles.length
		? `<div class="ckl-subsection">${__("Attachments")}</div><div class="ckl-attachments">${tiles.join("")}</div>`
		: "";

	// Heading read off the docfield, not written here: the card now shows a
	// note per section too, so "Notes" over the document-level one no longer
	// says which note it is -- and only the JSON knows what it is called.
	const notesLine = doc.notes
		? `<div class="ckl-subsection">${cklEsc(
				checklistFieldLabel(doctype, "notes", __("Pending Task"))
			)}</div><div class="ckl-notes">${cklEsc(doc.notes)}</div>`
		: "";

	// A failed hydrate zeroes the answer chips and every grid. Saying so beats
	// rendering a complete-looking but empty checklist.
	const loadWarning = doc.__loadFailed
		? `<div class="ckl-warning">${__("Could not load this checklist's answers — open it to see them.")}</div>`
		: "";

	return `
		<div class="ckl-card">
			<div class="ckl-card-head">
				<div class="ckl-card-id">
					<a class="ckl-name" href="${route}">${cklEsc(doc.name)}</a>
					<div class="ckl-meta">${date} &nbsp;·&nbsp; ${cklEsc(checkedBy)}</div>
				</div>
				<div class="ckl-head-right">
					<div class="ckl-chips">
						<span class="ckl-chip ckl-yes">✓ ${yes}</span>
						<span class="ckl-chip ${no > 0 ? "ckl-no" : "ckl-zero"}">✗ ${no}</span>
						<span class="ckl-chip ckl-na">N/A ${na}</span>
					</div>
					<button class="btn btn-xs btn-primary ckl-edit-btn" data-ckl-doctype="${cklEsc(doctype)}" data-ckl-name="${cklEsc(doc.name)}">${__("Edit")}</button>
				</div>
			</div>
			<div class="ckl-card-body">
				${loadWarning}
				${renderChecklistFields(doctype, doc)}
				${notesLine}
				${attachBlock}
			</div>
		</div>`;
}

// Heading for the document-level notes summary, read off the docfield for the
// same reason renderChecklistCard reads its own (only the JSON knows what the
// field is called). One heading covers four doctypes, so the first checklist
// that declares a label wins -- they agree today, and if one is ever
// relabelled alone the panel still prints a real label rather than a stale
// literal. That is not hypothetical: the four were relabelled from "General
// Notes" to "Pending Task" and nothing here had to change except this
// last-resort fallback.
//
// The function keeps its name, and the field is still `notes`: the rename was
// a display-label change only, so touching either would be renaming storage to
// follow a caption.
function checklistGeneralNotesLabel(groups) {
	for (const group of groups) {
		const label = checklistFieldLabel(group.doctype, "notes", null);
		if (label) return label;
	}
	return __("Pending Task");
}

// The four checklists each end with a document-level `notes` field, labelled
// "Pending Task": the one place on the whole sheet where a mechanic writes
// something nobody asked for. Printed only at the foot of its own card -- after every answer grid and
// every attachment strip -- it was the last thing a service advisor reached,
// four separate scrolls apart. This panel hoists all four to the top of the
// modal so they are read first, side by side; the cards below still print
// theirs in place, unchanged.
//
// A checklist with no note, or none created yet, still gets a row: in a
// four-row panel a missing row and an empty one look identical, and only one
// of them means "nobody wrote anything".
function renderChecklistGeneralNotesSummary(groups) {
	if (!groups.length) return "";

	const rows = [];
	groups.forEach((group) => {
		const name = __(group.doctype);
		if (!group.docs.length) {
			rows.push({ name, value: null });
			return;
		}
		group.docs.forEach((doc) => {
			// A project may carry two checklists of the same type. Two rows
			// labelled "Job Checklist" leave which note belongs to which sheet
			// unanswerable, so the docname disambiguates -- appended only when
			// there is something to disambiguate.
			rows.push({
				name: group.docs.length > 1 ? `${name} · ${doc.name}` : name,
				value: doc.notes,
			});
		});
	});

	const body = rows
		.map(
			(row) => `
				<div class="ckl-summary-row">
					<div class="ckl-summary-name">${cklEsc(row.name)}</div>
					<div class="ckl-summary-note${row.value ? "" : " ckl-muted"}">${row.value ? cklEsc(row.value) : "—"}</div>
				</div>`
		)
		.join("");

	return `
		<div class="ckl-summary">
			<div class="ckl-summary-title">${cklEsc(checklistGeneralNotesLabel(groups))}</div>
			${body}
		</div>`;
}

function showChecklistsDialog(frm, groups) {
	const sections = groups
		.map((group) => {
			const count = group.docs.length;
			const body = count
				? group.docs.map((doc) => renderChecklistCard(group.doctype, doc)).join("")
				: `<div class="ckl-empty">— ${__("None created yet")}</div>`;
			return `
				<div class="ckl-section">
					<div class="ckl-section-title">
						${cklEsc(__(group.doctype))} <span class="ckl-badge">${count}</span>
					</div>
					${body}
				</div>`;
		})
		.join("");

	const html = `
		<style>
			.ckl-wrap { font-size: 13px; line-height: 1.45; color: #1f2937; }
			.ckl-section { margin-bottom: 26px; }
			.ckl-section-title { font-weight: 600; font-size: 15px; margin-bottom: 10px; display: flex; align-items: center; gap: 8px; }
			.ckl-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; font-size: 11px; padding: 0 7px; border-radius: 999px; background: #eef2ff; color: #4338ca; font-weight: 600; }
			.ckl-empty { color: #9ca3af; padding: 4px 0 8px; }
			/* General Notes panel: same card shell as a checklist card, so it
			   reads as part of the modal rather than a banner over it. */
			.ckl-summary { border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; box-shadow: 0 1px 2px rgba(16,24,40,.04); padding: 14px 18px 6px; margin-bottom: 26px; }
			.ckl-summary-title { font-weight: 600; font-size: 11px; letter-spacing: .05em; text-transform: uppercase; color: #9ca3af; margin-bottom: 6px; }
			.ckl-summary-row { display: grid; grid-template-columns: minmax(150px, 220px) 1fr; gap: 8px 16px; padding: 9px 0; border-bottom: 1px solid #f1f3f5; }
			.ckl-summary-row:last-child { border-bottom: 0; }
			.ckl-summary-name { font-weight: 600; font-size: 12px; color: #374151; }
			/* The same pre-wrap block the note bodies get: a General Note is
			   multi-line free text and must not run off the panel. */
			.ckl-summary-note { font-size: 12px; color: #4b5563; white-space: pre-wrap; overflow-wrap: anywhere; }
			.ckl-card { border: 1px solid #e5e7eb; border-radius: 12px; margin-bottom: 14px; background: #fff; box-shadow: 0 1px 2px rgba(16,24,40,.04); overflow: hidden; }
			.ckl-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 14px 18px; background: #f9fafb; border-bottom: 1px solid #eef0f2; }
			.ckl-card-id { display: flex; flex-direction: column; gap: 2px; }
			.ckl-name { font-weight: 600; font-size: 14px; color: #111827; }
			.ckl-meta { color: #6b7280; font-size: 12px; }
			.ckl-card-body { padding: 6px 18px 18px; }
			.ckl-notes { font-size: 12px; color: #4b5563; margin-top: 4px; white-space: pre-wrap; overflow-wrap: anywhere; background: #f9fafb; border: 1px solid #eef0f2; border-radius: 8px; padding: 10px 12px; }
			.ckl-warning { font-size: 12px; font-weight: 600; color: #92400e; background: #fef3c7; border: 1px solid #fde68a; border-radius: 8px; padding: 10px 12px; margin-top: 10px; }
			.ckl-chips { display: flex; gap: 6px; }
			.ckl-chip { font-size: 11px; padding: 3px 10px; border-radius: 999px; font-weight: 600; }
			.ckl-yes { background: #dcfce7; color: #166534; }
			.ckl-no { background: #fee2e2; color: #991b1b; }
			.ckl-zero { background: #f3f4f6; color: #6b7280; }
			.ckl-na { background: #f3f4f6; color: #6b7280; }
			.ckl-subsection { font-weight: 600; font-size: 11px; letter-spacing: .05em; text-transform: uppercase; color: #9ca3af; margin: 18px 0 6px; }
			/* A section note gets the loudest treatment on the card: the grey
			   subsection heading turns red and carries a filled badge. Ordered
			   after .ckl-subsection/.ckl-notes so these win without !important. */
			.ckl-subsection-note { display: flex; align-items: center; gap: 6px; color: #b91c1c; }
			.ckl-note-alert { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 16px; height: 16px; border-radius: 50%; background: #dc2626; color: #fff; font-size: 11px; font-weight: 700; line-height: 1; letter-spacing: 0; text-transform: none; }
			.ckl-notes-flagged { background: #fef2f2; border-color: #fecaca; color: #7f1d1d; }
			.ckl-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 0 32px; }
			.ckl-field { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 0; border-bottom: 1px solid #f1f3f5; min-height: 34px; }
			.ckl-field-label { color: #4b5563; font-size: 12px; }
			.ckl-val { font-weight: 600; font-size: 12px; text-align: right; white-space: nowrap; }
			.ckl-field-value-group { display: flex; align-items: center; gap: 8px; }
			.ckl-who { font-weight: 500; color: #6b7280; font-style: italic; }
			.ckl-muted { color: #cbd5e1; }
			.ckl-item-grid { display: grid; grid-template-columns: minmax(260px, 1fr) 64px 64px 64px minmax(120px, .35fr); border: 1px solid #eef0f2; border-radius: 8px; overflow: hidden; background: #fff; }
			.ckl-item-head { background: #f9fafb; color: #6b7280; font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; padding: 8px 10px; border-bottom: 1px solid #eef0f2; }
			.ckl-item-row { display: contents; }
			.ckl-item-row > div { padding: 8px 10px; border-bottom: 1px solid #f1f3f5; color: #4b5563; font-size: 12px; min-height: 34px; }
			.ckl-item-row:last-child > div { border-bottom: 0; }
			.ckl-item-desc { color: #374151; }
			.ckl-item-answer { text-align: center; }
			.ckl-item-check { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 999px; background: #dcfce7; color: #166534; font-weight: 700; }
			.ckl-item-who { color: #6b7280; font-style: italic; }
			.ckl-pill { padding: 2px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; }
			.ckl-pill-yes { background: #dcfce7; color: #166534; }
			.ckl-pill-no { background: #fee2e2; color: #991b1b; }
			.ckl-pill-na { background: #f1f3f5; color: #6b7280; }
			.ckl-attach-link { color: #2563eb; cursor: pointer; }
			.ckl-attach-link:hover { text-decoration: underline; }
			.ckl-attachments { display: flex; flex-wrap: wrap; gap: 12px; }
			.ckl-attach { width: 120px; cursor: pointer; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; background: #fff; transition: box-shadow .15s, border-color .15s; }
			.ckl-attach:hover { border-color: #c7d2fe; box-shadow: 0 2px 8px rgba(16,24,40,.08); }
			.ckl-thumb-img { width: 100%; height: 84px; object-fit: cover; display: block; background: #f3f4f6; }
			.ckl-thumb-file { width: 100%; height: 84px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13px; color: #6b7280; background: #f3f4f6; }
			.ckl-attach-label { font-size: 11px; color: #4b5563; padding: 6px 8px; border-top: 1px solid #f1f3f5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.ckl-head-right { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
			.ckl-edit-btn { white-space: nowrap; }
		</style>
		<div class="ckl-wrap">${renderChecklistGeneralNotesSummary(groups)}${sections}</div>`;

	const dialog = new frappe.ui.Dialog({
		title: __("Checklists for {0}", [frm.doc.name]),
		fields: [{ fieldtype: "HTML", fieldname: "preview" }],
		size: "extra-large",
		primary_action_label: __("Close"),
		primary_action: () => dialog.hide(),
	});

	dialog.show();

	const $body = dialog.get_field("preview").$wrapper;
	$body.html(html);

	// Open a preview when an attachment tile or link is clicked (both carry data-url).
	$body.on("click", "[data-url]", function () {
		openChecklistAttachmentPreview($(this).attr("data-url"), $(this).attr("data-title"));
	});
	$body.on("click", ".ckl-edit-btn", function (event) {
		event.stopPropagation();
		dialog.hide();
		frappe.set_route("Form", $(this).attr("data-ckl-doctype"), $(this).attr("data-ckl-name"));
	});

	// Expand the dialog close to full screen so dense checklist data is readable.
	dialog.$wrapper.find(".modal-dialog").css({ "max-width": "95vw", width: "95vw" });
	dialog.$wrapper.find(".modal-body").css({ "max-height": "82vh", "overflow-y": "auto" });
}


// Las funciones relacionadas con la validación de pagos se han movido al archivo payment_validation.js

// Hides toolbar controls we don't want on the Project form: the custom "Actions"
// and "View" dropdown groups and the previous/next record arrows.
//
// Uses injected CSS scoped to a class we add only to the Project form page, so it
// (a) survives Frappe re-rendering the custom buttons after refresh — a plain
// hide() loses that race — and (b) affects the Project doctype only. Frappe stores
// each group label as data-label="encodeURIComponent(label)", so we build the
// selector the same way to stay correct under any UI language.
function hideProjectToolbarButtons(frm) {
	const STYLE_ID = "project-toolbar-tweaks";
	if (!document.getElementById(STYLE_ID)) {
		const actionsLabel = encodeURIComponent(__("Actions"));
		const viewLabel = encodeURIComponent(__("View"));
		const style = document.createElement("style");
		style.id = STYLE_ID;
		style.textContent = `
			.project-hide-toolbar .inner-group-button[data-label="${actionsLabel}"],
			.project-hide-toolbar .inner-group-button[data-label="${viewLabel}"],
			.project-hide-toolbar .prev-doc,
			.project-hide-toolbar .next-doc { display: none !important; }
		`;
		document.head.appendChild(style);
	}

	frm.page.wrapper.addClass("project-hide-toolbar");
}

function insertValidateBankTransferPaymentButton(frm) {
	frm.add_custom_button(__('Validate Bank Transfer Payment'), () => {
		try {
			if (window.erpnext && window.erpnext.projects && window.erpnext.projects.payment_validation) {
				window.erpnext.projects.payment_validation.validateBankTransferPayment(frm);
			} else if (erpnext.projects.payment_validation) {
				erpnext.projects.payment_validation.validateBankTransferPayment(frm);
			} else {
				throw new Error("Payment validation module not loaded");
			}
		} catch (error) {
			console.error("Error accessing payment validation module:", error);
			frappe.msgprint({
				title: 'Error',
				indicator: 'red',
				message: 'No se pudo cargar el módulo de validación de pagos. Por favor, inténtelo de nuevo.'
			});
		}
	});
}

function getLanguages() {
	const lang = frappe?.boot?.user?.language || 'nl'
	return new Set(['nl', 'en', 'uk', 'es', lang])
}


async function insertTranslation(frm) {
	const languages = getLanguages()
	const { aws_url } = await frappe.db.get_doc('Queue Settings')
	const { aws_url: chatbot_url } = await frappe.db.get_doc('Whatsapp Config')
	const fields = ['notes', 'internal_notes', 'client_description', 'diagnose_result']

	for (const field of fields) {
		const field_dict = frm.fields_dict[field]

		if (!field_dict) continue

		const quill = field_dict.quill || field_dict.editor?.quill || field_dict.editor;
		const fieldContainer = document.querySelector(`div[data-fieldname="${field}"][data-fieldtype="Text Editor"]`)

		if (!fieldContainer) continue

		const container = fieldContainer.querySelector('.clearfix')
		const fieldElement = document.createElement('div')
		fieldElement.id = `field-${field}`
		if (!container || container.querySelector(`#${fieldElement.id}`)) continue;
		container.style = 'display:flex;gap:1rem;align-items:center;'
		container.appendChild(fieldElement)

		new frappe.ui.FieldTranslator({
			docname: frm.docname,
			field_container: fieldContainer,
			field_element: fieldElement,
			field: field,
			languages: [...languages],
			chatbot_url,
			aws_url,
			quill
		})
	}
}

async function deactivateChatbot(phone_number) {
	const conversations = await frappe.db.get_list('Conversation', { filters: { from: phone_number } })
	for (const conversation of conversations) {
		await frappe.db.set_value('Conversation', conversation.name, { 'is_auto_reply': 0, 'seen': 0 })
	}
}
