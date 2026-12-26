// My ALS Mobility — patient-facing SMART on FHIR R4 app
// Keep the shared summary object so every page uses the same retrieved records.
"use strict";
var summary = null;
var smartClient = null;
var retrievalStatus = {};
var journeyOrigin = "dash-view";
var careOrigin = "dash-view";
var shareOrigin = "dash-view";
var currentTopic = "mobility-topic";
var sessionEquipment = [];
var shareBundle = null;
var shareBusy = false;
var refCache = new Map();
var params = new URLSearchParams(location.search);
var cameBackFromAuth = params.has("code") || params.has("error") || params.has("state");

function byId(id) { return document.getElementById(id); }
function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}
function put(id, text) { byId(id).textContent = text; }
function action(label, handler, className) {
    var button = el("button", className || "secondary-action", label);
    button.type = "button";
    button.addEventListener("click", handler);
    return button;
}
function icon(name, className) {
    var span = el("span", className || "card-icon");
    span.setAttribute("aria-hidden", "true");
    span.appendChild(el("i", "fa-solid fa-" + name));
    return span;
}
function safeText(value, fallback) { return value == null || value === "" ? (fallback || "Not recorded") : String(value); }
function formatSimpleDate(value) {
    if (!value) return "Date not recorded";
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) value += "T12:00:00";
    var date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// --------------- BUTTONS AND NAVIGATION ----------------------
function showView(viewId) {
    var section = byId(viewId);
    if (!section) throw new Error("Page not found: " + viewId);
    document.querySelectorAll(".app-view").forEach(function (view) { view.hidden = view !== section; });
    document.querySelector(".site-header").hidden = viewId === "signed-out";
    byId("sign-out").hidden = viewId === "signed-out";
    window.scrollTo(0, 0);
    // Move keyboard focus to the page heading, rather than a now-hidden button.
    var heading = section.querySelector("h2, h1");
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
}
function route(id, fn) { byId(id).addEventListener("click", function () { if (summary) fn(summary); }); }
route("home-button", showDashboard);
route("summary-button", showSummary);
route("care-button", function (data) { careOrigin = "dash-view"; showCareTeam(data); });
route("records-button", function (data) { shareOrigin = "dash-view"; showShareRecords(data); });
route("appts-button", showAppts);
route("equip-button", showEquips);
route("journey-button", function (data) { journeyOrigin = "dash-view"; showExplore(data); });
route("explore-equip", function (data) { journeyOrigin = "equips-view"; showExplore(data); });
route("equip-care", function (data) { careOrigin = "equips-view"; showCareTeam(data); });
route("health-care", function (data) { careOrigin = "record"; showCareTeam(data); });
route("health-share", function (data) { shareOrigin = "record"; showShareRecords(data); });
document.querySelectorAll(".back-button").forEach(function (button) {
    button.addEventListener("click", function () {
        if (!summary) return;
        var from = button.closest(".app-view").id;
        if (from === "explore-view" && journeyOrigin === "equips-view") showEquips(summary);
        else if (from === "team" && careOrigin === "explore-view") showExplore(summary);
        else if (from === "team" && careOrigin === "appts-view") showAppts(summary);
        else if (from === "team" && careOrigin === "equips-view") showEquips(summary);
        else if (from === "team" && careOrigin === "record") showSummary(summary);
        else if (from === "records-view" && shareOrigin === "record") showSummary(summary);
        else showDashboard(summary);
    });
});
byId("sign-out").addEventListener("click", function (event) {
    event.preventDefault();
    // Clear app session, not a promise of logout from the remote identity provider.
    sessionEquipment = []; summary = null; shareBundle = null; refCache.clear();
    clearShare();
    sessionStorage.clear();
    //location.replace("./");
    window.location.href = "demo.html";
});
function showJourneyTopic(topicId) {
    if (!byId(topicId) || !byId(topicId).classList.contains("journey-panel")) return;
    currentTopic = topicId;
    document.querySelectorAll(".journey-panel").forEach(function (panel) { panel.hidden = panel.id !== topicId; });
    document.querySelectorAll(".journey-tab").forEach(function (tab) { tab.setAttribute("aria-pressed", String(tab.dataset.topic === topicId)); });
    byId("journey-select").value = topicId;
}
document.querySelectorAll(".journey-tab").forEach(function (tab) { tab.addEventListener("click", function () { showJourneyTopic(tab.dataset.topic); }); });
byId("journey-select").addEventListener("change", function (event) { showJourneyTopic(event.target.value); });

// --------------- FHIR RETRIEVAL ----------------------
// A failed search is not the same as an empty successful search.
// Follow same-server next links, with a bounded limit to prevent an endless loop.
function serverUrl(client) { return String(client.state && client.state.serverUrl || "").replace(/\/$/, ""); }
function sameServerUrl(client, value) {
    try {
        var base = new URL(serverUrl(client) + "/");
        var url = new URL(value, base);
        return url.origin === base.origin && url.pathname.startsWith(base.pathname);
    } catch (error) { return false; }
}
async function search(client, type, patientId, query) {
    var rows = [];
    try {
        var next = type + "?" + (query || "patient=" + encodeURIComponent(patientId)) + "&_count=100";
        var visited = new Set();
        while (next) {
            if (visited.has(next) || visited.size >= 20) throw new Error("Search page limit reached");
            visited.add(next);
            var bundle = await client.request(next);
            if (!bundle || bundle.resourceType !== "Bundle") throw new Error("Expected a FHIR search bundle");
            (bundle.entry || []).forEach(function (entry) {
                if (entry.resource && entry.resource.resourceType === type && (!entry.search || entry.search.mode !== "include")) rows.push(entry.resource);
            });
            var nextLink = (bundle.link || []).find(function (link) { return link.relation === "next"; });
            next = nextLink && nextLink.url;
            if (next && !sameServerUrl(client, next)) throw new Error("Unexpected pagination URL");
        }
        retrievalStatus[type] = "success";
        return rows;
    } catch (error) {
        retrievalStatus[type] = rows.length ? "partial" : "error";
        return rows;
    }
}
// Normalize relative, same-server absolute and versioned resource references.
// Do not equate another server's resource with a local resource just by ID.
function refKey(reference) {
    var ref = typeof reference === "string" ? reference : reference && reference.reference;
    if (!ref) return "";
    var base = smartClient && serverUrl(smartClient);
    if (base && ref.startsWith(base + "/")) ref = ref.slice(base.length + 1);
    return ref.replace(/\/_history\/[^/]+$/, "");
}
function resourceKey(resource) { return resource && resource.resourceType && resource.id ? resource.resourceType + "/" + resource.id : ""; }
function resolveRecord(reference, data) {
    var key = refKey(reference);
    return (data && data.resourceIndex && data.resourceIndex.get(key)) || null;
}
async function readReference(client, reference, data) {
    var key = refKey(reference);
    if (!key || !/^(Practitioner|PractitionerRole|Organization|Location|Device|Medication)\/[A-Za-z0-9.-]{1,64}$/.test(key)) return null;
    if (data.resourceIndex.has(key)) return data.resourceIndex.get(key);
    if (!refCache.has(key)) refCache.set(key, client.request(key).then(function (resource) {
        if (resourceKey(resource) !== key) return null;
        data.resourceIndex.set(key, resource);
        return resource;
    }).catch(function () { data.referenceFailures.add(key); return null; }));
    return refCache.get(key);
}
var resourceQueries = {
    problems: "Condition", allergies: "AllergyIntolerance", medications: "MedicationRequest", immunizations: "Immunization",
    results: "Observation", careteam: "CareTeam", appointment: "Appointment", servicerequest: "ServiceRequest",
    deviceuse: "DeviceUseStatement", devicerequest: "DeviceRequest", careplan: "CarePlan", consent: "Consent",
    encounter: "Encounter", documents: "DocumentReference", nutrition: "NutritionOrder"
};
async function loadSummary(client) {
    smartClient = client; retrievalStatus = {}; refCache.clear();
    var id = client.patient.id;
    if (!id) throw new Error("No patient was selected.");
    var keys = Object.keys(resourceQueries);
    var rows = await Promise.all([client.patient.read()].concat(keys.map(function (key) { return search(client, resourceQueries[key], id); })));
    var data = { patient: rows[0], resourceIndex: new Map(), referenceFailures: new Set() };
    data.resourceIndex.set(resourceKey(data.patient), data.patient);
    keys.forEach(function (key, i) {
        data[key] = rows[i + 1];
        data[key].forEach(function (resource) { if (resourceKey(resource)) data.resourceIndex.set(resourceKey(resource), resource); });
    });
    // Resolve only references in the selected patient's data; no broad provider-directory search.
    var refs = [];
    data.careteam.forEach(function (team) { (team.participant || []).forEach(function (p) { refs.push(p.member, p.onBehalfOf); }); });
    data.appointment.forEach(function (appt) { (appt.participant || []).forEach(function (p) { refs.push(p.actor); }); });
    data.servicerequest.concat(data.devicerequest).forEach(function (r) { refs.push(r.requester); });
    data.deviceuse.forEach(function (r) { refs.push(r.device); });
    data.devicerequest.forEach(function (r) { refs.push(r.codeReference); });
    data.medications.forEach(function (r) { refs.push(r.medicationReference); });
    await Promise.all(refs.filter(Boolean).map(function (ref) { return readReference(client, ref, data); }));
    var more = [];
    data.resourceIndex.forEach(function (r) { if (r.resourceType === "PractitionerRole") { more.push(r.practitioner, r.organization); more.push(...(r.location || [])); } });
    await Promise.all(more.filter(Boolean).map(function (ref) { return readReference(client, ref, data); }));
    summary = data;
    return data;
}

// --------------- SHARED FORMATTERS ----------------------
function emptyMessage(type) {
    if (retrievalStatus[type] === "error") return "Unable to retrieve records";
    if (retrievalStatus[type] === "partial") return "Some records could not be retrieved";
    return "No records found";
}
function fillList(id, items, label, resourceType) {
    var list = byId(id); list.textContent = "";
    if (!items.length) { list.appendChild(el("li", "empty-state", emptyMessage(resourceType))); return; }
    items.forEach(function (item) {
        var li = el("li"); var content = label(item);
        if (content instanceof Node) li.appendChild(content); else li.textContent = content || "Unnamed";
        list.appendChild(li);
    });
    if (retrievalStatus[resourceType] === "partial") list.appendChild(el("li", "empty-state", "Some records could not be retrieved."));
}
function formatDeviceStatus(status) {
    return ({ active: "In use", completed: "Use completed", stopped: "No longer in use", intended: "Intended", "on-hold": "On hold", "entered-in-error": "Record entered in error" })[status] || safeText(status, "Status not recorded");
}
function deviceUseName(item, data) {
    var device = resolveRecord(item.device, data);
    return (item.device && item.device.display) || (device && ((device.deviceName || [])[0] || {}).name) || (device && codeText(device.type)) || "Device not specified";
}
function labelReference(reference, data) {
    var resource = resolveRecord(reference, data);
    if (reference && reference.display) return reference.display;
    if (resource && resource.resourceType === "PractitionerRole") return labelReference(resource.practitioner, data);
    if (resource && Array.isArray(resource.name)) return formatName(resource);
    return resource && resource.name || "Not recorded";
}
function statusPill(text) { return el("span", "record-status", text); }
function recordBody(title, details, status) {
    var div = el("div", "record-body");
    div.appendChild(el("strong", "record-title", title));
    if (details) div.appendChild(el("span", "record-details", details));
    if (status) div.appendChild(statusPill(status));
    return div;
}
function recordedDate(r) {
    var date = r.effectiveDateTime || r.effectivePeriod && r.effectivePeriod.end || r.recordedDate || r.recordedOn || r.authoredOn || r.issued;
    return date ? " · " + formatSimpleDate(date) : "";
}
function conceptStatus(r) { return codeText(r.clinicalStatus); }
function usable(r) { return r.status !== "entered-in-error" && !["entered-in-error", "refuted"].includes(codeText(r.verificationStatus)); }
function clinicalRows(data, key) { return (data[key] || []).filter(usable); }
function roleNames(item) { return (item.role || []).map(codeText).filter(Boolean); }
function normalRole(role) {
    var name = role.toLowerCase().trim().replace(/\s+/g, " ");
    return ({ "pt": "physical therapist", "physiotherapist": "physical therapist", "ot": "occupational therapist", "pcp": "primary care provider", "atp": "assistive technology professional", "speech-language pathologist": "speech language pathologist" })[name] || name;
}
var roleDescriptions = {
    "neurologist": "Helps manage your ALS symptoms and discuss your treatment and mobility needs.",
    "physical therapist": "Helps assess your mobility and find suitable mobility equipment.",
    "occupational therapist": "Helps adapt your everyday activities and living space to your changing needs.",
    "nurse care coordinator": "Helps coordinate services and communication across your care team.",
    "care coordinator": "Helps coordinate services and communication across your care team.",
    "primary care physician": "Helps manage your overall health and coordinate other medical needs.",
    "primary care provider": "Helps manage your overall health and coordinate other medical needs.",
    "assistive technology professional": "Helps select and tailor equipment to your needs.",
    "social worker": "Can help you explore available support and resources.",
    "speech language pathologist": "Helps assess speech, communication and swallowing needs."
};
function getCareTeamMembers(data) {
    var members = [], keys = new Map();
    data.careteam.filter(function (team) { return team.status === "active" || !team.status; }).forEach(function (team) {
        (team.participant || []).forEach(function (p) {
            var now = Date.now();
            if (p.period && ((p.period.end && Date.parse(p.period.end) < now) || (p.period.start && Date.parse(p.period.start) > now))) return;
            var key = refKey(p.member);
            if (key && keys.has(key)) {
                var existing = keys.get(key); (p.role || []).forEach(function (role) { if (!roleNames(existing).includes(codeText(role))) existing.role.push(role); });
            } else {
                var record = resolveRecord(p.member, data);
                var item = { ...p, role: [...(p.role && p.role.length ? p.role : record && record.resourceType === "PractitionerRole" ? record.code || [] : [])] }; members.push(item); if (key) keys.set(key, item);
            }
        });
    });
    return members;
}
function filterCareTeam(members, roles) {
    return members.filter(function (item) {
        return (item.role || []).some(function (role) {
            return roles.includes(normalRole(codeText(role))) || (role.coding || []).some(function (coding) { return roles.includes(normalRole(coding.display || "")); });
        });
    });
}
function memberKeys(item, data) {
    var key = refKey(item.member), role = resolveRecord(item.member, data);
    return [key, role && role.resourceType === "PractitionerRole" && refKey(role.practitioner)].filter(Boolean);
}
function appointmentsWithMembers(appointments, members) {
    var keys = members.flatMap(function (member) { return memberKeys(member, summary); });
    return appointments.filter(function (appt) {
        return (appt.participant || []).some(function (p) {
            var key = refKey(p.actor), role = resolveRecord(p.actor, summary);
            return keys.includes(key) || (role && role.resourceType === "PractitionerRole" && keys.includes(refKey(role.practitioner)));
        });
    });
}
function memberName(item, data) { return labelReference(item.member, data); }
function contactProvider(reference, origin) {
    careOrigin = origin; showCareTeam(summary);
    var key = refKey(reference), members = getCareTeamMembers(summary);
    var index = members.findIndex(function (m) { return memberKeys(m, summary).includes(key); });
    if (index < 0) {
        var role = resolveRecord(reference, summary);
        if (role && role.resourceType === "PractitionerRole") index = members.findIndex(function (m) { return memberKeys(m, summary).includes(refKey(role.practitioner)); });
    }
    if (index >= 0) {
        var card = byId("provider-" + index);
        if (card) { card.classList.add("selected-provider"); card.scrollIntoView({ block: "center" }); card.focus({ preventScroll: true }); }
    }
}
function careTeamLabel(item) {
    var row = el("div", "care-team-row");
    row.appendChild(icon("user", "journey-icon"));
    var text = el("div", "care-team-text");
    var roles = roleNames(item);
    text.appendChild(el("span", "care-team-role", roles.join(" · ") || "Role not recorded"));
    text.appendChild(el("strong", "record-title", memberName(item, summary)));
    var role = roles.map(normalRole).find(function (r) { return roleDescriptions[r]; });
    if (role) text.appendChild(el("span", "record-details", roleDescriptions[role]));
    row.appendChild(text);
    if (refKey(item.member)) row.appendChild(action("Contact", function () { contactProvider(item.member, "explore-view"); }, "secondary-action compact-action"));
    return row;
}

// --------------- PAGES ----------------------
function showDashboard(data) {
    showView("dash-view");
    var name = formatWelcomeName(data.patient);
    put("welcome", name ? "Welcome, " + name + "!" : "Welcome!");
    var upcoming = getUpcomingAppointments(data.appointment), next = upcoming[0];
    put("next-appt-info", next ? next.description || "Appointment" : retrievalStatus.Appointment === "error" ? "Unable to retrieve appointments" : "No upcoming appointments found");
    put("next-appt-date", next ? formatAppointmentDate(next.start) : "");
    put("next-appt-status", next ? formatAppointmentStatus(next.status) : "");
    byId("next-appt-status").hidden = !next;
}
function professionalDetails(item, data) {
    var member = resolveRecord(item.member, data), org = resolveRecord(item.onBehalfOf, data);
    var role = member && member.resourceType === "PractitionerRole" ? member : null;
    var person = role ? resolveRecord(role.practitioner, data) : member;
    var clinic = role && resolveRecord(role.organization, data) || org;
    // Only explicitly work contacts, or telecom on a professional role.
    var phones = (role && role.telecom || []).filter(t => t.system === "phone" && t.use !== "home" && t.use !== "mobile")
        .concat((person && person.telecom || []).filter(t => t.system === "phone" && t.use === "work"));
    var locations = (role && role.location || []).map(ref => resolveRecord(ref, data)).filter(Boolean);
    var address = locations.map(l => l.address).filter(Boolean)[0] || (clinic && clinic.address || []).find(a => a.use === "work" || !a.use) || (person && person.address || []).find(a => a.use === "work");
    var addressText = address && (address.text || [].concat(address.line || [], address.city || [], address.state || [], address.postalCode || []).filter(Boolean).join(", "));
    var unavailable = data.referenceFailures.has(refKey(item.member));
    return { phone: phones.find(t => t.value), location: [locations[0] && locations[0].name, clinic && clinic.name || item.onBehalfOf && item.onBehalfOf.display || role && role.organization && role.organization.display, addressText].filter(Boolean).join(" · "), unavailable: unavailable };
}
function showCareTeam(data) {
    showView("team");
    var index = 0;
    fillList("care-team-list", getCareTeamMembers(data), function (item) {
        var card = el("article", "provider-card surface"); card.id = "provider-" + index++; card.tabIndex = -1;
        card.appendChild(icon("user", "provider-icon"));
        var details = el("div", "provider-details");
        details.appendChild(el("h3", "", memberName(item, data)));
        var roles = roleNames(item);
        details.appendChild(el("p", "care-team-role", roles.join(" · ") || "Role not recorded"));
        var role = roles.map(normalRole).find(r => roleDescriptions[r]);
        if (role) details.appendChild(el("p", "", roleDescriptions[role]));
        card.appendChild(details);
        var contact = el("div", "provider-contact"), info = professionalDetails(item, data);
        var phone = el("div", "contact-row"); phone.appendChild(icon("phone", "small-icon"));
        var phoneText = info.phone && info.phone.value;
        if (phoneText) {
            var maskedPhone = phoneText.replace(
                /(\d{3})-\d{3}-(\d{4})/,
                "$1-XXX-$2"
            );

            phone.appendChild(
                el("span", "", maskedPhone)
            );
        } else {
            phone.appendChild(
                el("span", "", info.unavailable
                    ? "Unable to retrieve phone"
                    : "Phone not recorded")
            );
        }
        contact.appendChild(phone);
        var loc = el("div", "contact-row"); loc.appendChild(icon("location-dot", "small-icon")); loc.appendChild(el("span", "", info.location || "Practice location not recorded")); contact.appendChild(loc);
        card.appendChild(contact); return card;
    }, "CareTeam");
}
function relatedReferrals(appt, data) {
    var keys = (appt.basedOn || []).map(refKey);
    return data.servicerequest.filter(r => keys.includes(resourceKey(r)));
}
function referralCardData(item) {
    return { title: codeText(item.code) || "Service not specified", details: "Requested by: " + labelReference(item.requester, summary) + " · " + formatRequestIntent(item.intent) + (item.authoredOn ? " · " + formatSimpleDate(item.authoredOn) : ""), status: formatRequestStatus(item.status) };
}
function referralCard(item) {
    var r = referralCardData(item);
    return recordBody(r.title, r.details, r.status);
}
function appointmentProviders(appt, data) {
    return (appt.participant || []).map(p => p.actor).filter(ref => /^(Practitioner|PractitionerRole)\//.test(refKey(ref)));
}
function visitDocuments(appt, data) {
    var related = data.encounter.filter(e => (e.appointment || []).some(ref => refKey(ref) === resourceKey(appt))).map(resourceKey);
    return data.documents.filter(d => d.status === "current" && (d.context && d.context.encounter || []).some(ref => related.includes(refKey(ref))) &&
        // Do not call arbitrary clinical notes a visit summary.
        (d.type && d.type.coding || []).some(c => c.system === "http://loinc.org" && ["11492-6", "34133-9", "18842-5"].includes(c.code)));
}
function documentPanel(doc) {
    var panel = el("div", "visit-document"); panel.appendChild(el("strong", "", doc.description || codeText(doc.type) || "Visit document"));
    (doc.content || []).forEach(function (c) {
        var a = c.attachment || {};
        if (a.data && a.contentType === "text/plain") {
            try { var bytes = Uint8Array.from(atob(a.data), x => x.charCodeAt(0)); panel.appendChild(el("p", "", new TextDecoder().decode(bytes))); } catch (e) { panel.appendChild(el("p", "", "Document content could not be read.")); }
        } else if (a.data && a.contentType === "application/pdf") {
            panel.appendChild(action("View PDF", function () { try { var bytes = Uint8Array.from(atob(a.data), x => x.charCodeAt(0)); var url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); var link = el("a", "secondary-action", "Open PDF"); link.href = url; link.target = "_blank"; link.rel = "noopener"; panel.appendChild(link); setTimeout(() => URL.revokeObjectURL(url), 120000); } catch (e) { panel.appendChild(el("p", "", "PDF could not be opened.")); } }));
        } else if (a.url) {
            panel.appendChild(action("Open document", async function () {
                // Only authorized same-server binary requests; no arbitrary external fetch.
                if (!sameServerUrl(smartClient, a.url)) { panel.appendChild(el("p", "", "Document is hosted externally. Request it from your provider.")); return; }
                try {
                    var binary = await smartClient.request(a.url);
                    if (binary.resourceType !== "Binary" || !binary.data || !["application/pdf", "text/plain"].includes(binary.contentType)) throw new Error("Unsupported document");
                    var bytes = Uint8Array.from(atob(binary.data), x => x.charCodeAt(0));
                    var url = URL.createObjectURL(new Blob([bytes], { type: binary.contentType }));
                    var link = el("a", "secondary-action", "Open retrieved document"); link.href = url; link.target = "_blank"; link.rel = "noopener"; panel.appendChild(link);
                    // URL is temporary and belongs to this page session.
                    setTimeout(() => URL.revokeObjectURL(url), 120000);
                } catch (e) { panel.appendChild(el("p", "", "Unable to retrieve this document.")); }
            }));
        } else panel.appendChild(el("p", "", "Document content unavailable."));
    });
    return panel;
}
function appointmentCard(appt, data) {
    var card = el("article", "surface appointment-card"), top = el("div", "appointment-top");
    var date = appt.start && new Date(appt.start);
    if (date && !Number.isNaN(date.getTime())) {
        var chip = el("div", "calendar-date"); chip.setAttribute("aria-label", formatSimpleDate(appt.start));
        chip.appendChild(el("span", "", date.toLocaleString("en-US", { month: "short" }).toUpperCase())); chip.appendChild(el("strong", "", date.getDate())); chip.appendChild(el("small", "", date.getFullYear())); top.appendChild(chip);
    }
    var info = recordBody(appt.description || "Appointment", formatAppointmentDate(appt.start), formatAppointmentStatus(appt.status));
    var refs = appointmentProviders(appt, data);
    if (refs.length) info.appendChild(el("p", "record-details", refs.map(ref => labelReference(ref, data)).join(" · ")));
    var reason = (appt.reasonCode || []).map(codeText).filter(Boolean).concat((appt.reasonReference || []).map(r => labelReference(r, data)).filter(t => t !== "Not recorded"));
    if (reason.length) info.appendChild(el("p", "record-details", "Visit reason: " + reason.join("; ")));
    var locationRefs = (appt.participant || []).map(p => p.actor).filter(ref => refKey(ref).startsWith("Location/"));
    if (locationRefs.length) info.appendChild(el("p", "record-details", "Location: " + locationRefs.map(ref => labelReference(ref, data)).join("; ")));
    top.appendChild(info); card.appendChild(top);
    var linked = relatedReferrals(appt, data);
    if (linked.length) { var block = el("div", "ivory-panel"); block.appendChild(el("h4", "", "Related referrals")); linked.forEach(r => block.appendChild(referralCard(r))); card.appendChild(block); }
    else if ((appt.basedOn || []).length) card.appendChild(el("p", "muted", "A linked referral is referenced but its details are unavailable."));
    if (appt.patientInstruction) { var instructions = el("div", "sage-panel"); instructions.appendChild(el("h4", "", "Instructions from your record")); instructions.appendChild(el("p", "", appt.patientInstruction)); card.appendChild(instructions); }
    else if (appt.status === "booked" && appt.start && Date.parse(appt.start) > Date.now()) {
        var prep = el("div", "sage-panel"); prep.appendChild(el("h4", "", "Preparing for your visit")); prep.appendChild(el("p", "", "General guidance: Bring your questions and ask your provider if there are any specific instructions.")); card.appendChild(prep);
    }
    var buttons = el("div", "action-row");
    refs.forEach(function (ref) { if (getCareTeamMembers(data).some(m => memberKeys(m, data).includes(refKey(ref)))) buttons.appendChild(action(refs.length === 1 ? "Contact provider" : "Contact " + labelReference(ref, data), () => contactProvider(ref, "appts-view"))); });
    var docs = appt.status === "fulfilled" ? visitDocuments(appt, data) : [];
    if (docs.length) {
        var holder = el("div", "visit-documents"); holder.hidden = true; docs.forEach(d => holder.appendChild(documentPanel(d)));
        var viewButton = action("View visit summary", function () { holder.hidden = !holder.hidden; viewButton.setAttribute("aria-expanded", String(!holder.hidden)); }, "primary-action");
        viewButton.setAttribute("aria-expanded", "false"); buttons.prepend(viewButton); card.appendChild(buttons); card.appendChild(holder);
    } else if (buttons.children.length) card.appendChild(buttons);
    return card;
}
function showAppts(data) {
    showView("appts-view");
    var upcoming = getUpcomingAppointments(data.appointment);
    var past = data.appointment.filter(item => ["fulfilled", "noshow"].includes(item.status)).sort((a, b) => Date.parse(b.start || 0) - Date.parse(a.start || 0));
    var other = data.appointment.filter(item => !upcoming.includes(item) && !past.includes(item));
    var linked = new Set(data.appointment.flatMap(appt => relatedReferrals(appt, data).map(resourceKey)));
    fillList("upcoming-appt-list", upcoming, item => appointmentCard(item, data), "Appointment");
    fillList("past-appt-list", past, item => appointmentCard(item, data), "Appointment");
    fillList("referral-list", data.servicerequest.filter(r => !linked.has(resourceKey(r))), r => { var card = el("article", "surface"); card.appendChild(referralCard(r)); return card; }, "ServiceRequest");
    byId("other-appts").hidden = !other.length && retrievalStatus.Appointment !== "error";
    fillList("other-appt-list", other, item => appointmentCard(item, data), "Appointment");
}
function equipmentCard(item, data, isRequest) {
    var card = el("article", "surface"), top = el("div", "person-heading");
    top.appendChild(icon("wheelchair"));
    var name = isRequest ? deviceRequestName(item) : deviceUseName(item, data);
    var status = isRequest ? formatRequestStatus(item.status) + " · " + formatRequestIntent(item.intent) : formatDeviceStatus(item.status);
    top.appendChild(recordBody(name, "", status)); card.appendChild(top);
    if (isRequest) {
        card.appendChild(el("p", "record-details", "Requested by: " + labelReference(item.requester, data) + (item.authoredOn ? " · " + formatSimpleDate(item.authoredOn) : "")));
        if (item.intent === "proposal" || item.status === "draft") card.appendChild(el("p", "", "This record does not confirm an equipment order, insurance approval or delivery."));
    } else {
        card.appendChild(el("p", "record-details", "Use began: " + formatSimpleDate(item.timingPeriod && item.timingPeriod.start || item.timingDateTime)));
        var source = refKey(item.source);
        card.appendChild(el("p", "muted", source === resourceKey(data.patient) ? "Patient-reported · recorded in health record" : "From your health record"));
    }
    return card;
}
function showEquips(data) {
    showView("equips-view");
    var valid = data.deviceuse.filter(usable), active = valid.filter(r => r.status === "active");
    var powerChair = /power(ed)? wheelchair|electric wheelchair/i;

    var usesPowerChair = active.some(item =>
        powerChair.test(deviceUseName(item, data))
    );

    var hasChairRequest = data.devicerequest.some(item =>
        usable(item) &&
        ["draft", "active", "on-hold"].includes(item.status) &&
        powerChair.test(deviceRequestName(item))
    );

    if (usesPowerChair) {
        put("equipment-journey-title",
            "Living with your power wheelchair");

        put("equipment-journey-description",
            "Explore fitting, adjustments and training as your needs change.");

    } else if (hasChairRequest) {
        put("equipment-journey-title",
            "Planning for your power wheelchair");

        put("equipment-journey-description",
            "Understand what comes next and how your care team can help.");

    } else {
        put("equipment-journey-title",
            "Considering a power wheelchair?");

        put("equipment-journey-description",
            "Explore your options and learn how to get started.");
    }
    fillList("current-equip", active, r => equipmentCard(r, data, false), "DeviceUseStatement");
    fillList("equip-request", data.devicerequest.filter(usable), r => equipmentCard(r, data, true), "DeviceRequest");
    var previous = valid.filter(r => r.status !== "active"); byId("previous-equipment").hidden = !previous.length;
    fillList("previous-equip", previous, r => equipmentCard(r, data, false), "DeviceUseStatement");
    renderLocalEquipment();
}
var editEquipmentIndex = -1;
function openEquipmentForm(index) {
    editEquipmentIndex = index;
    var item = sessionEquipment[index];
    byId("equipment-type").value = item ? item.type : "";
    byId("equipment-other").value = item ? item.other : "";
    byId("equipment-date").value = item ? item.date : "";
    byId("equipment-date").max = new Date().toISOString().slice(0, 10);
    byId("equipment-other-wrap").hidden = byId("equipment-type").value !== "Other equipment";
    byId("equipment-other").required = !byId("equipment-other-wrap").hidden;
    byId("equipment-form").hidden = false; byId("equipment-type").focus();
}
byId("add-equip").addEventListener("click", () => openEquipmentForm(-1));
byId("cancel-equip").addEventListener("click", () => { byId("equipment-form").hidden = true; byId("add-equip").focus(); });
byId("equipment-type").addEventListener("change", function () { byId("equipment-other-wrap").hidden = this.value !== "Other equipment"; byId("equipment-other").required = !byId("equipment-other-wrap").hidden; });
byId("equipment-form").addEventListener("submit", function (e) {
    e.preventDefault(); var item = { type: byId("equipment-type").value, other: byId("equipment-other").value.trim(), date: byId("equipment-date").value };
    if (!item.type || (item.type === "Other equipment" && !item.other)) return;
    if (editEquipmentIndex >= 0) sessionEquipment[editEquipmentIndex] = item; else sessionEquipment.push(item);
    this.hidden = true; renderLocalEquipment(); byId("add-equip").focus();
});
function renderLocalEquipment() {
    byId("self-report-section").hidden = !sessionEquipment.length;
    fillList("self-equip", sessionEquipment, function (item) {
        var card = el("article", "surface");
        card.appendChild(recordBody(item.type === "Other equipment" ? item.other : item.type, "Use began: " + formatSimpleDate(item.date), "Self-reported · session only"));
        var row = el("div", "action-row");
        row.appendChild(action("Edit", () => openEquipmentForm(sessionEquipment.indexOf(item))));
        row.appendChild(action("Remove", () => { sessionEquipment.splice(sessionEquipment.indexOf(item), 1); renderLocalEquipment(); byId("add-equip").focus(); }));
        card.appendChild(row); return card;
    });
}

// --------------- WHEELCHAIR JOURNEY ----------------------
// Match based on the recorded roles, not a hard-coded practitioner's name.
// Role labels are a heuristic; linked appointments are not a diagnosis or a progress tracker.
var journeyTopics = [
    { id: "mobility", roles: ["neurologist", "primary care physician", "primary care provider", "care coordinator", "nurse care coordinator"], heading: "Discuss your mobility", guidance: "Tell your care team which daily activities have become harder. Ask whether it is time to discuss mobility equipment." },
    { id: "eval", roles: ["physical therapist", "occupational therapist", "assistive technology professional"], heading: "Arrange or prepare for your evaluation", guidance: "If you have not arranged an evaluation, ask your care team how to get started." },
    { id: "custom", roles: ["physical therapist", "occupational therapist", "assistive technology professional"], heading: "Discuss features that work for you", guidance: "Think about seating, controls and activities you would like to be able to do. Discuss options with your therapist or equipment specialist." },
    { id: "home", roles: ["occupational therapist", "assistive technology professional"], heading: "Plan for your home", guidance: "Ask your team about doorway access, room layouts and suitable charging locations." },
    { id: "order", roles: ["neurologist", "primary care physician", "primary care provider", "care coordinator", "nurse care coordinator", "social worker"], heading: "Ask about the request", guidance: "Your care team or supplier can explain any remaining paperwork and coverage questions." },
    { id: "delivery", roles: ["physical therapist", "occupational therapist", "assistive technology professional"], heading: "Prepare for delivery and training", guidance: "Ask your team how training, adjustments and follow-up will be arranged." }
];
function showExplore(data) {
    showView("explore-view"); showJourneyTopic(currentTopic);
    var members = getCareTeamMembers(data);
    journeyTopics.forEach(function (topic) {
        var group = filterCareTeam(members, topic.roles);
        fillList(topic.id + "-care-team", group, careTeamLabel, "CareTeam");
        var appointments = appointmentsWithMembers(data.appointment, group);
        var nextBox = byId(topic.id + "-next"); nextBox.textContent = "";
        nextBox.appendChild(el("h4", "", topic.heading));
        var next = getUpcomingAppointments(appointments)[0];
        var message = topic.guidance;
        if (topic.id === "eval" && next) {
            // The appointment's purpose is shown from its record; don't infer it from a role.
            message = "You have an upcoming appointment with a member of this team: " + (next.description || "Appointment") + ". Ask whether it covers your wheelchair evaluation and bring your questions.";
        } else if (topic.id === "eval" && retrievalStatus.Appointment === "error") message = "Appointments could not be retrieved. Ask your care team if an evaluation has been arranged.";
        nextBox.appendChild(el("p", "", message));
        if (byId(topic.id + "-appt-list")) fillJourneyRecords(topic.id + "-appt-list", appointments, appointmentCardData, "Appointment");
    });
    // Description matching is only a topic filter, not a verified clinical workflow stage.
    var referrals = data.servicerequest.filter(item => /wheelchair|mobility|seating/i.test(codeText(item.code)));
    fillJourneyRecords("eval-referral-list", referrals, referralCardData, "ServiceRequest");
    var requests = data.devicerequest.filter(item => /wheelchair/i.test(deviceRequestName(item)));
    fillJourneyRecords("order-list", requests, function (item) { return { title: deviceRequestName(item), details: "Request type: " + formatRequestIntent(item.intent) + " · Requested by: " + labelReference(item.requester, data), status: formatRequestStatus(item.status) }; }, "DeviceRequest");
}
function fillJourneyRecords(id, items, formatter, type) {
    fillList(id, items, function (item) {
        var r = formatter(item);
        var card = recordBody(r.title, r.details, r.status);

        if (type === "Appointment") {
            var providers = appointmentProviders(item, summary);
            var locations = (item.participant || [])
                .map(p => p.actor)
                .filter(ref => refKey(ref).startsWith("Location/"));

            if (locations.length) {
                card.appendChild(
                    el("p", "record-details",
                        "Location: " + locations.map(ref =>
                            labelReference(ref, summary)
                        ).join(", ")
                    )
                );
            }

            if (providers.length) {
                var names = providers.map(function (provider) {
                    return labelReference(provider, summary);
                });

                card.appendChild(
                    el("p", "appointment-provider",
                        "With: " + names.join(", "))
                );
            }

            // Display available summaries for completed visits
            if (item.status === "fulfilled") {
                var documents = visitDocuments(item, summary);

                if (documents.length) {
                    var details = el("details", "visit-document");
                    details.appendChild(
                        el("summary", "", "View visit summary")
                    );

                    documents.forEach(function (doc) {
                        details.appendChild(documentPanel(doc));
                    });

                    card.appendChild(details);
                }
            }
        }

        return card;
    }, type);
}

// --------------- HEALTH SUMMARY ----------------------
// Only display explicitly documented functional findings. Never infer safety,
// feeding, ventilation needs or resuscitation status from an ALS diagnosis.
function observationsFor(data, labels, codes) {
    return clinicalRows(data, "results").filter(r => ["final", "amended", "corrected"].includes(r.status) && (
        (r.code && r.code.coding || []).some(c => c.system === "http://loinc.org" && codes.includes(c.code)) ||
        labels.includes(normalRole(codeText(r.code)))
    ));
}
function observationValue(r) {
    if (r.valueQuantity && r.valueQuantity.value != null) return r.valueQuantity.value + " " + (r.valueQuantity.unit || "");
    if (r.valueCodeableConcept) return codeText(r.valueCodeableConcept);
    if (r.valueString) return r.valueString;
    if (r.valueBoolean != null) return r.valueBoolean ? "Yes" : "No";
    if (r.valueInteger != null) return String(r.valueInteger);
    return "";
}
function clinicalResult(r) { return (codeText(r.code) || "Result") + ": " + (observationValue(r) || "Value not recorded") + recordedDate(r); }
function missingClinical(type) { return retrievalStatus[type] === "error" ? "Unable to retrieve records" : retrievalStatus[type] === "partial" ? "Some records unavailable; no matching result found" : "Not recorded in available records"; }
function observationLines(data, labels, codes) {
    var obs = observationsFor(data, labels, codes);
    return obs.length ? obs.map(clinicalResult) : [missingClinical("Observation")];
}
function dailyCareSections(data) {
    var use = clinicalRows(data, "deviceuse").filter(r => r.status === "active");
    // Device text is used only to group an explicitly recorded device, not to infer functional status.
    function deviceLines(regex) { return use.filter(r => regex.test(deviceUseName(r, data))).map(r => deviceUseName(r, data) + recordedDate(r)); }
    var mobility = deviceLines(/wheelchair|walker|rollator|cane|walking aid|crutch/i);
    var respiratory = deviceLines(/ventilator|bipap|bp ap|noninvasive ventilation|non-invasive ventilation|cough assist|suction|cpap|tracheostomy/i);
    var feeding = deviceLines(/feeding tube|gastrostomy|peg tube/i);
    var communication = deviceLines(/eye.gaze|communication device|speech.generating/i);
    var transfer = observationLines(data, ["transfer assistance", "mobility assistance", "functional mobility"], []);
    var breath = observationLines(data, ["respiratory support", "forced vital capacity", "fvc"], []);
    var swallow = observationLines(data, ["swallowing", "swallowing status", "feeding assistance", "diet texture"], []);
    var speech = observationLines(data, ["communication", "communication needs", "communication preferences"], []);
    var nutrition = clinicalRows(data, "nutrition").filter(r => r.status === "active").map(r => "Diet order: " + ((r.oralDiet && r.oralDiet.type || []).map(codeText).filter(Boolean).join(", ") || "details recorded in nutrition order") + recordedDate(r));
    if (retrievalStatus.NutritionOrder === "error") nutrition.push("Diet orders: Unable to retrieve records");
    return [
        { title: "Mobility and transfers", icon: "wheelchair", lines: (mobility.length ? mobility : [missingClinical("DeviceUseStatement")]).concat(transfer.map(s => "Transfer / mobility findings: " + s)) },
        { title: "Respiratory support", icon: "wind", lines: respiratory.concat(breath) },
        { title: "Nutrition and swallowing", icon: "utensils", lines: feeding.concat(nutrition, swallow) },
        { title: "Communication", icon: "comments", lines: communication.concat(speech) }
    ];
}
function codeStatusLines(data) {
    return observationLines(data, ["code status", "resuscitation status"], []);
}
function directiveRecords(data) {
    return clinicalRows(data, "consent").filter(r => r.scope && ((r.scope.coding || []).some(c => c.system === "http://terminology.hl7.org/CodeSystem/consentscope" && c.code === "adr") || normalRole(codeText(r.scope)) === "advance directive"));
}
function planLabel(r) { return (r.title || r.description || "Care plan") + " · " + safeText(r.status, "Status not recorded"); }
function consentLabel(r) { return ((r.category || []).map(codeText).filter(Boolean).join(", ") || "Advance directive record") + " · " + safeText(r.status, "Status not recorded") + (r.dateTime ? " · " + formatSimpleDate(r.dateTime) : ""); }
function allergyLabel(r) { return (codeText(r.code) || "Allergy not specified") + (conceptStatus(r) ? " · " + conceptStatus(r) : "") + (r.criticality ? " · Criticality: " + r.criticality : "") + recordedDate(r); }
function medLabel(r) { var details = (r.dosageInstruction || []).map(d => d.text).filter(Boolean).join("; "); return medicationName(r) + (details ? " · " + details : "") + " · " + safeText(r.status, "Status not recorded") + recordedDate(r); }
function conditionLabel(r) { return (codeText(r.code) || "Condition not specified") + (conceptStatus(r) ? " · " + conceptStatus(r) : "") + recordedDate(r); }
function immunizationLabel(r) { return (codeText(r.vaccineCode) || "Immunization") + " · " + safeText(r.status, "Status not recorded") + (r.occurrenceDateTime ? " · " + formatSimpleDate(r.occurrenceDateTime) : ""); }
function showSummary(data) {
    showView("record"); put("identity-name", formatName(data.patient)); put("identity", formatAge(data.patient.birthDate) + " · Born " + formatSimpleDate(data.patient.birthDate));
    var active = clinicalRows(data, "problems").filter(r => conceptStatus(r) === "active");
    put("identity-condition", active.map(r => codeText(r.code)).filter(Boolean).join(" · ") || "No active condition identified in available records");
    fillList("allergies", clinicalRows(data, "allergies"), allergyLabel, "AllergyIntolerance");
    put("code-status", codeStatusLines(data).join("; "));
    var daily = byId("daily-care"); daily.textContent = "";
    dailyCareSections(data).forEach(function (section) {
        var row = el("div", "daily-row"); row.appendChild(icon(section.icon, "journey-icon"));
        var details = el("div"); details.appendChild(el("h4", "", section.title)); section.lines.forEach(line => details.appendChild(el("p", "record-details", line))); row.appendChild(details); daily.appendChild(row);
    });
    fillList("problems", clinicalRows(data, "problems"), conditionLabel, "Condition");
    fillList("medications", clinicalRows(data, "medications"), medLabel, "MedicationRequest");
    fillList("results", clinicalRows(data, "results"), clinicalResult, "Observation");
    fillList("immunizations", clinicalRows(data, "immunizations"), immunizationLabel, "Immunization");
    fillList("health-contacts", getCareTeamMembers(data), item => memberName(item, data) + " — " + (roleNames(item).join(", ") || "Role not recorded"), "CareTeam");
    fillList("care-plans", clinicalRows(data, "careplan"), planLabel, "CarePlan");
    fillList("directives", directiveRecords(data), consentLabel, "Consent");
}

// --------------- SHARE RECORDS ----------------------
// Use the same clinical records and functional narrative as the on-screen overview.
// This is an IPS-style R4 document; formal conformance needs an IPS validator.
function loinc(code, display) { return { coding: [{ system: "http://loinc.org", code: code, display: display }] }; }
function escapeXml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]); }
function narrative(lines) { return { status: "generated", div: '<div xmlns="http://www.w3.org/1999/xhtml">' + lines.map(t => "<p>" + escapeXml(t) + "</p>").join("") + "</div>" }; }
function ipsBundle(data) {
    var entries = [], map = new Map();
    // Build real UUID fullUrls without changing the source resources or their server IDs.
    function entry(resource) {
        if (!resource) return null;
        var key = resourceKey(resource);
        if (key && map.has(key)) return map.get(key);
        var result = { fullUrl: "urn:uuid:" + crypto.randomUUID(), resource: JSON.parse(JSON.stringify(resource)) };
        entries.push(result); if (key) map.set(key, result); return result;
    }
    var patient = entry(data.patient);
    // Do not export home addresses, patient identifiers or other unnecessary demographics in this demo.
    ["address", "telecom", "identifier", "contact", "photo", "link", "communication", "maritalStatus", "multipleBirthBoolean", "multipleBirthInteger"].forEach(k => delete patient.resource[k]);
    var author = entry({ resourceType: "Organization", name: "My ALS Mobility (academic demonstration)" });
    function section(title, code, records, lines, type) {
        var displayed = lines.length ? lines.slice() : [emptyMessage(type)];
        if (retrievalStatus[type] === "partial") displayed.push("Some records could not be retrieved.");
        var out = { title: title, code: loinc(code, title), text: narrative(displayed) };
        var list = records.map(entry).filter(Boolean);
        if (list.length) out.entry = list.map(e => ({ reference: e.fullUrl }));
        else if (!lines.length) out.emptyReason = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "unavailable", display: "Unavailable" }], text: emptyMessage(type) };
        return out;
    }
    var problems = clinicalRows(data, "problems"), allergies = clinicalRows(data, "allergies"), meds = clinicalRows(data, "medications"), immun = clinicalRows(data, "immunizations"), results = clinicalRows(data, "results");
    var use = clinicalRows(data, "deviceuse"), plans = clinicalRows(data, "careplan"), directives = directiveRecords(data);
    // DeviceUseStatement requires a device reference. Include resolved Device records,
    // otherwise retain the recorded display as narrative rather than manufacture a device.
    var deviceRecords = use.filter(r => { var d = resolveRecord(r.device, data); if (d && d.resourceType === "Device") { entry(d); return true; } return false; });
    meds.forEach(r => { var m = resolveRecord(r.medicationReference, data); if (m) entry(m); });
    var careLines = plans.map(planLabel).concat(
        ["Equipment requests: " + (clinicalRows(data, "devicerequest").map(r => deviceRequestName(r) + " — " + formatRequestStatus(r.status) + " / " + formatRequestIntent(r.intent)).join("; ") || emptyMessage("DeviceRequest"))],
        ["Referrals: " + (clinicalRows(data, "servicerequest").map(r => serviceRequestLabel(r) + " — Requested by: " + labelReference(r.requester, data)).join("; ") || emptyMessage("ServiceRequest"))],
        ["Care contacts: " + (getCareTeamMembers(data).map(m => memberName(m, data) + " — " + roleNames(m).join(", ")).join("; ") || emptyMessage("CareTeam"))]
    );
    var sections = [
        section("Problems", "11450-4", problems, problems.map(conditionLabel), "Condition"),
        section("Allergies and intolerances", "48765-2", allergies, allergies.map(allergyLabel), "AllergyIntolerance"),
        section("Medication summary", "10160-0", meds, meds.map(medLabel), "MedicationRequest"),
        section("Immunizations", "11369-6", immun, immun.map(immunizationLabel), "Immunization"),
        section("Results", "30954-2", results, results.map(clinicalResult), "Observation"),
        section("Medical devices", "46264-8", deviceRecords, use.map(r => deviceUseName(r, data) + " — " + formatDeviceStatus(r.status) + recordedDate(r)), "DeviceUseStatement"),
        section("Functional status", "47420-5", [], dailyCareSections(data).flatMap(s => s.lines.map(line => s.title + ": " + line)), "Observation"),
        section("Plan of care", "18776-5", plans, careLines, "CarePlan"),
        section("Advance directives", "42348-3", directives, directives.map(consentLabel).concat(["Code status: " + codeStatusLines(data).join("; ")]), "Consent")
    ];
    // Make references to included resources resolve locally. Keep meaningful display
    // values for external references; do not request unrelated resources for export.
    function rewrite(node) {
        if (!node || typeof node !== "object") return;
        if (typeof node.reference === "string") {
            var key = refKey(node.reference), included = map.get(key);
            if (included) node.reference = included.fullUrl;
            else if (!node.reference.startsWith("#")) {
                var original = resolveRecord(node, data);
                if (!node.display && original) node.display = labelReference(node, data);
                // Preserve a required reference, using an absolute server URL when possible.
                if (smartClient && /^[A-Za-z]+\/[A-Za-z0-9.-]+$/.test(key)) node.reference = serverUrl(smartClient) + "/" + key;
            }
        }
        Object.values(node).forEach(rewrite);
    }
    entries.forEach(e => rewrite(e.resource));
    var now = new Date().toISOString();
    var composition = { resourceType: "Composition", status: "final", type: loinc("60591-5", "Patient summary Document"), subject: { reference: patient.fullUrl }, date: now, title: "International Patient Summary", author: [{ reference: author.fullUrl }], section: sections };
    entries.unshift({ fullUrl: "urn:uuid:" + crypto.randomUUID(), resource: composition });
    return { resourceType: "Bundle", identifier: { system: "urn:ietf:rfc:3986", value: "urn:uuid:" + crypto.randomUUID() }, type: "document", timestamp: now, entry: entries };
}
function clearShare() {
    byId("share-confirm").checked = false; byId("share").disabled = true;
    byId("share-output").hidden = true; byId("share-link").value = "";
    byId("open-link").removeAttribute("href"); byId("qr").textContent = ""; byId("qr").style.display = "none";
    put("share-status", ""); byId("share-preview").hidden = true;
    byId("preview-button").setAttribute("aria-expanded", "false");
}
function isDemoPatient(data) {
    return (data.patient.identifier || []).some(i => i.system === "https://example.org/als-care-manager/demo-patient" && /^ALS-DEMO-/.test(i.value || ""));
}
function showShareRecords(data) {
    showView("records-view"); put("share-name", formatName(data.patient));
    if (!shareBusy) { clearShare(); shareBundle = ipsBundle(data); }
    byId("share-confirm").disabled = !isDemoPatient(data);
    if (!isDemoPatient(data)) put("share-status", "Sharing is disabled for this record. Only marked synthetic demonstration patients may use this public demo service.");
}
byId("preview-button").addEventListener("click", function () {
    if (!shareBundle) return;
    var preview = byId("share-preview"); preview.hidden = !preview.hidden; this.setAttribute("aria-expanded", String(!preview.hidden));
    if (preview.hidden) return; preview.textContent = "";
    shareBundle.entry[0].resource.section.forEach(function (s) {
        preview.appendChild(el("h4", "", s.title));
        var parsed = new DOMParser().parseFromString(s.text.div, "application/xml");
        Array.from(parsed.getElementsByTagName("p")).forEach(p => preview.appendChild(el("p", "", p.textContent)));
    });
    var details = el("details"); details.appendChild(el("summary", "", "Technical FHIR document (all included fields)"));
    details.appendChild(el("pre", "json-preview", JSON.stringify(shareBundle, null, 2))); preview.appendChild(details);
});
byId("share-confirm").addEventListener("change", function () { byId("share").disabled = !this.checked || shareBusy || !summary || !isDemoPatient(summary); });
byId("share").addEventListener("click", async function () {
    if (shareBusy || !summary || !isDemoPatient(summary) || !byId("share-confirm").checked || !shareBundle) return;
    shareBusy = true; this.disabled = true; byId("share-output").hidden = true; byId("share-link").value = ""; byId("qr").textContent = "";
    try { await createHealthLink(summary, shareBundle); }
    catch (error) { put("share-status", "Unable to create sharing link. " + (error.message || "Please try again.")); }
    finally { shareBusy = false; this.disabled = !byId("share-confirm").checked; }
});
byId("copy-link").addEventListener("click", async function () {
    try { await navigator.clipboard.writeText(byId("share-link").value); put("share-status", "Link copied."); }
    catch (error) { byId("share-link").focus(); byId("share-link").select(); put("share-status", "Select and copy the link manually."); }
});
async function createHealthLink(data, bundle) {
    // Existing SMART Health Link encryption and hosting flow, retained from starter.
    put("share-status", "Encrypting the summary…");
    var jose = await import("https://cdn.jsdelivr.net/npm/jose@4.15.5/+esm");
    var keyBytes = crypto.getRandomValues(new Uint8Array(32));
    var key = base64url(keyBytes);
    var token = await new jose.CompactEncrypt(new TextEncoder().encode(JSON.stringify(bundle))).setProtectedHeader({ alg: "dir", enc: "A256GCM", cty: "application/fhir+json" }).encrypt(keyBytes);
    put("share-status", "Hosting the encrypted file…");
    var created = await fetch("https://api.vaxx.link/api/shl", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    if (!created.ok) throw new Error("Could not create a health link (" + created.status + ").");
    var shl = await created.json();
    if (!shl.id || !shl.managementToken) throw new Error("Demo host did not return a valid link.");
    var uploaded = await fetch("https://api.vaxx.link/api/shl/" + encodeURIComponent(shl.id) + "/file", { method: "POST", headers: { "content-type": "application/fhir+json", authorization: "Bearer " + shl.managementToken }, body: token });
    if (!uploaded.ok) throw new Error("Could not host the encrypted summary (" + uploaded.status + ").");
    if (!summary || summary !== data) return;
    var payload = { url: "https://api.vaxx.link/api/shl/" + encodeURIComponent(shl.id), key: key, label: "International Patient Summary" };
    var viewer = "https://viewer.tcpdev.org/shlink.html#shlink:/" + base64url(JSON.stringify(payload));
    byId("share-output").hidden = false; byId("share-link").value = viewer; byId("open-link").href = viewer;
    if (typeof QRCode !== "undefined") try { drawQr(viewer); } catch (e) { put("share-status", "Link created. QR code unavailable; copy the link instead."); return; }
    put("share-status", typeof QRCode === "undefined" ? "Link created. QR code unavailable; copy the link instead." : "Scan the code or copy the link.");
}
function drawQr(text) {
    var holder = byId("qr"); holder.style.display = "block"; holder.textContent = "";
    new QRCode(holder, { text: text, width: 240, height: 240, correctLevel: QRCode.CorrectLevel.L });
}

function formatAppointmentDate(dateString) {
    if (!dateString) {
        return "Date not recorded";
    } //checks whether the date is missing or empty
    else {
        var date = new Date(dateString);
        if (Number.isNaN(date.getTime())) {
            return "Date unavailable";
        }
        return date.toLocaleString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short"
        });
    }
}

//appointment status formatting function
function formatAppointmentStatus(status) {
    var readableLabels = {
        booked: "Scheduled",
        fulfilled: "Completed",
        cancelled: "Cancelled",
        proposed: "Proposed",
        pending: "Awaiting confirmation",
        noshow: "Missed appointment",
        arrived: "Arrived",
        "checked-in": "Checked in",
        waitlist: "On waiting list",
        "entered-in-error": "Record entered in error"
    };

    return readableLabels[status] || status || "Status not recorded";
    //if value is not found at status, return status. if no status, status not recorded
}

//function to show appointment labels
function appointmentLabel(item) {
    return (item.description || "Appointment") +
        " — " + formatAppointmentDate(item.start) +
        " — " + formatAppointmentStatus(item.status);
}

//function to show device requests
function deviceRequestName(item) {
    return codeText(item.codeCodeableConcept) ||
        (item.codeReference && item.codeReference.display) ||
        (resolveRecord(item.codeReference, summary) && codeText(resolveRecord(item.codeReference, summary).type)) ||
        "Device not specified";
}

//function for Request Status (Referrals)
function formatRequestStatus(status) {
    var readableStatus = {
        active: "Active",
        draft: "Draft",
        "on-hold": "On hold",
        revoked: "Cancelled",
        completed: "Completed",
        "entered-in-error": "Record entered in error",
        unknown: "Unknown"
    };
    return readableStatus[status] || status || "Status not recorded";
}

//function for Request Intent for referrals
function formatRequestIntent(intent) {
    var readableIntent = {
        proposal: "Proposal",
        plan: "Plan",
        order: "Order"
    };
    return readableIntent[intent] || intent || "Intent not recorded";
}

//function to show referrals
function serviceRequestLabel(item) {
    //return service name, status, and intent
    return (codeText(item.code) || "Service not specified") +
        " - " + formatRequestStatus(item.status) +
        " - " + formatRequestIntent(item.intent);
}

//helper function for upcoming appointment filter
function getUpcomingAppointments(appointments) {
    //get current date
    var now = new Date();

    //filter the appointments
    var upcomingAppts = appointments.filter(item =>
        item.start &&
        item.status === "booked" &&
        new Date(item.start) > now
    );
    upcomingAppts.sort((a, b) =>
        //compares two appointments chronologically 
        //compares their start dates
        new Date(a.start) - new Date(b.start)
    );
    return upcomingAppts;
}



function appointmentCardData(item) {
    return {
        title: item.description || "Appointment",
        details: formatAppointmentDate(item.start),
        status: formatAppointmentStatus(item.status)
    };
}



function codeText(codeable) {
    if (!codeable) return "";
    if (codeable.text) return codeable.text;
    var coding = (codeable.coding || [])[0];
    return (coding && (coding.display || coding.code)) || "";
}

function medicationName(resource) {
    return codeText(resource.medicationCodeableConcept)
        || (resource.medicationReference && resource.medicationReference.display)
        || (resolveRecord(resource.medicationReference, summary) && codeText(resolveRecord(resource.medicationReference, summary).code))
        || "Medication";
}

function resultLine(resource) {
    var name = codeText(resource.code) || "Result";
    var quantity = resource.valueQuantity;
    if (quantity && quantity.value != null) {
        return name + ": " + quantity.value + (quantity.unit ? " " + quantity.unit : "");
    }
    if (resource.valueString) return name + ": " + resource.valueString;
    return name;
}

function formatName(patient) {
    //takes the patient.name and checks if it's array. if yes, sets it to empty array
    //filters by item in names array aka [Abdul, LastName]
    var names = Array.isArray(patient.name) ? patient.name : [];
    var name = names.filter(function (item) { return item.use === "official"; })[0] || names[0]; //OR operator
    if (!name) return "Name not recorded";
    if (name.text) return name.text;
    var given = Array.isArray(name.given) ? name.given.join(" ") : "";
    return (given + " " + (name.family || "")).trim() || "Name not recorded"; //returns a string, given name + family name or given name or Name not recorded
}

//helper function for welcome name
function formatWelcomeName(patient) {
    var names = Array.isArray(patient.name) ? patient.name : [];
    var name = names.filter(function (item) { return item.use === "official"; })[0] || names[0]; //OR operator
    if (!name) return "";
    var given = Array.isArray(name.given) ? name.given[0] : "";
    return given || "";
}

//helper function for formatting age
function formatAge(birthDate) {
    if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return "Age not recorded";
    var parts = birthDate.split("-");
    var year = Number(parts[0]);
    var month = Number(parts[1] || 1) - 1;
    var day = Number(parts[2] || 1);
    var today = new Date();
    var age = today.getFullYear() - year;
    if (today.getMonth() < month || (today.getMonth() === month && today.getDate() < day)) age -= 1;
    return age + " years";
}

function base64url(value) {
    var bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
    var binary = "";
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}



function showError(error) {
    byId("error").hidden = false;
    put("error", (error && error.message) || "Unable to sign in. Please try again.");
    if (!summary) byId("basic-signin").hidden = false;
}
// Start SMART only after all helpers and event listeners have been initialized.
if (typeof FHIR !== "undefined") {
    FHIR.oauth2.ready().then(loadSummary).then(showDashboard).catch(function (error) {
        if (cameBackFromAuth || smartClient) showError(error);
    });
} else {
    showError(new Error("Unable to load the SMART client. Check your internet connection."));
}
