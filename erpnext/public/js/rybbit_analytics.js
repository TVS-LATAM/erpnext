// Rybbit analytics for the desk: page views, navigation flow and session per employee.
// Loaded through erpnext.bundle.js, so it runs on every desk page.

const RYBBIT_SCRIPT_URL = "https://167-99-32-6.sslip.io/api/script.js?siteId=a31d66f394d9";

function identifyRybbitUser() {
	const user = frappe.session && frappe.session.user;
	if (!user || user === "Guest" || !window.rybbit) return;

	window.rybbit.identify(user, {
		name: frappe.session.user_fullname || user,
	});
}

function loadRybbit() {
	if (document.querySelector(`script[src="${RYBBIT_SCRIPT_URL}"]`)) return;

	const script = document.createElement("script");
	script.src = RYBBIT_SCRIPT_URL;
	script.defer = true;
	script.onload = identifyRybbitUser;
	document.head.appendChild(script);
}

loadRybbit();
