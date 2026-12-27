# My ALS Mobility

A patient-facing SMART on FHIR app that helps patients with amyotrophic lateral sclerosis (ALS) navigate the process of obtaining a custom power wheelchair, access their health records, and share relevant care information across healthcare settings.

- **App:** [Launch My ALS Mobility](https://ubhatt6-star.github.io/Smart-App/demo.html)
- **Repository:** [GitHub — Smart-App](https://github.com/ubhatt6-star/Smart-App)

## Launch instructions

| Item              | Configuration                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Starting URL      | [demo.html](https://ubhatt6-star.github.io/Smart-App/demo.html)                                              |
| Sandbox           | SMART Health IT R4                                                                                           |
| Launch mode       | Patient standalone (sandbox launch type `3`)                                                                 |
| Settings to enter | None. Configuration is included in `launch.html`. No account registration or manual data upload is required. |
| Test data         | Three synthetic patient profiles                                                                             |

### Steps

1. Open the app using the link above. Three fictional patients will appear.
2. Under **Arthur Allens**, click **Prepare & launch**. Wait for the sandbox sign-in page to open.
3. On **Patient Login**, confirm that Arthur Allens is selected and click **Login**. The sandbox accepts any password for demonstration purposes.
4. On **Authorize App Launch**, click **Approve**.
5. A successful launch displays the My ALS Mobility dashboard with **Welcome, Arthur!** at the top.
6. Select **Explore the Power Wheelchair Journey**.
7. Select **Finding your wheelchair**. This page should display educational guidance, relevant care team members, and Arthur's recorded wheelchair mobility evaluation and referral.
8. Select **Sign out** to return to the demo patient selection page and test another patient.

### Test the record sharing feature

1. Sign in as **Calvin Cole** using the same steps.
2. Select **Share My Records** from the dashboard.
3. Select **Preview information to be shared**.
4. Check the box confirming that this is synthetic patient information.
5. Select **Create sharing link and QR code**.
6. Select **Open shared summary** to view the information as a recipient, or scan the QR code with a phone.

### Available test patients

| Patient           | Clinical scenario                                                                                                               | What to test                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Beth Bennett**  | Walks independently indoors but experiences fatigue over longer distances. Has a physical therapy mobility assessment referral. | Early mobility planning and incomplete records.                           |
| **Arthur Allens** | Uses a four-wheel walker, has a scheduled wheelchair evaluation and a draft custom power wheelchair proposal.                   | Connections between referrals, appointments and equipment requests.       |
| **Calvin Cole**   | Uses a custom power wheelchair, BiPAP, cough assist, a feeding tube and an eye-gaze communication device.                       | Ongoing equipment needs, comprehensive health summary and record sharing. |

The public sandbox is temporary. The demo page checks whether a selected patient exists and restores the corresponding synthetic dataset if necessary. Reviewers do not need to update patient IDs manually.

If sign-in fails, return to the demo page and try again. If an upload may have failed, select **Check again without restoring** before attempting another upload.

## Requirement 1: Working app and clear purpose

**Intended users:** Patients with ALS and their caregivers, particularly those considering or obtaining a custom power wheelchair.

**Problem:** Obtaining a custom power wheelchair involves coordination between several care professionals, equipment suppliers, and insurers. While the process takes months, a patient's mobility needs may change. Patients may not know who to contact, whether an evaluation has been arranged, or what questions to bring to an appointment.

**My ALS Mobility** organizes relevant health information around that process rather than requiring patients to navigate their records independently.

### Changes from the starter app

The original patient standalone launch and record sharing functionality were retained and expanded.

| Feature                  | Purpose                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Power Wheelchair Journey | Six educational topics covering mobility discussions, wheelchair evaluation, customization, home preparation, ordering and coverage, and delivery. Each incorporates relevant patient records when available. |
| My Care Team             | Identifies professionals, explains their roles and displays available contact information.                                                                                                                    |
| Referrals & Appointments | Displays upcoming and past appointments, linked referrals and visit summaries when available.                                                                                                                 |
| My Assistive Equipment   | Distinguishes equipment in use from equipment requests. Patients can temporarily add self-reported equipment.                                                                                                 |
| My Health Summary        | Organizes clinical and functional information relevant to ALS care.                                                                                                                                           |
| Share My Records         | Expands the starter app's shareable summary to include ALS-specific care needs.                                                                                                                               |

The interface was redesigned with larger interaction targets, visible keyboard focus indicators, and responsive layouts.

## Requirement 2: FHIR data retrieval and use

**Server:** SMART Health IT R4 sandbox, using synthetic patient records.

`loadSummary()` retrieves the authenticated patient's ID from the SMART client. The reusable `search()` function constructs requests using this ID, requests up to 100 results per page, and follows pagination links for a maximum of 20 pages per resource type.

### FHIR resources and requests

All clinical retrieval requests use GET. Here, `{id}` represents the relevant patient or referenced resource ID.

| Resource           | Example request                              | Use                                                           |
| ------------------ | -------------------------------------------- | ------------------------------------------------------------- |
| Patient            | `Patient/{id}`                               | Name, age and demographics                                    |
| Condition          | `Condition?patient={id}&_count=100`          | Diagnoses                                                     |
| AllergyIntolerance | `AllergyIntolerance?patient={id}&_count=100` | Allergies                                                     |
| MedicationRequest  | `MedicationRequest?patient={id}&_count=100`  | Medication records                                            |
| Immunization       | `Immunization?patient={id}&_count=100`       | Vaccination history                                           |
| Observation        | `Observation?patient={id}&_count=100`        | Clinical results and functional care needs                    |
| CareTeam           | `CareTeam?patient={id}&_count=100`           | Care team directory and relevant professionals in the journey |
| Appointment        | `Appointment?patient={id}&_count=100`        | Upcoming and past appointments                                |
| ServiceRequest     | `ServiceRequest?patient={id}&_count=100`     | Referrals and their statuses                                  |
| DeviceUseStatement | `DeviceUseStatement?patient={id}&_count=100` | Equipment in use                                              |
| DeviceRequest      | `DeviceRequest?patient={id}&_count=100`      | Equipment requests and proposals                              |
| CarePlan           | `CarePlan?patient={id}&_count=100`           | Recorded care plans                                           |
| Consent            | `Consent?patient={id}&_count=100`            | Advance directive records                                     |
| Encounter          | `Encounter?patient={id}&_count=100`          | Links appointments to visit documentation                     |
| DocumentReference  | `DocumentReference?patient={id}&_count=100`  | Visit summaries                                               |
| NutritionOrder     | `NutritionOrder?patient={id}&_count=100`     | Recorded dietary instructions                                 |

Additional resources are retrieved through references in the patient's records, rather than through unrestricted searches.

| Resource         | Example request         | Use                                                  |
| ---------------- | ----------------------- | ---------------------------------------------------- |
| Practitioner     | `Practitioner/{id}`     | Provider names and professional contact details      |
| PractitionerRole | `PractitionerRole/{id}` | Professional roles and affiliations                  |
| Organization     | `Organization/{id}`     | Clinic information                                   |
| Location         | `Location/{id}`         | Practice and appointment locations                   |
| Device           | `Device/{id}`           | Equipment details                                    |
| Medication       | `Medication/{id}`       | Referenced medication information                    |
| Binary           | `Binary/{id}`           | Supported visit document attachments, when requested |

### How the resources relate

Care team members are matched to wheelchair journey topics using their professional roles. Appointments are associated with those professionals through participant references.

For example, Arthur has a referral for a physical therapy and wheelchair mobility evaluation. His scheduled appointment references that ServiceRequest through its `basedOn` element. His DeviceUseStatement describes the walker he currently uses, while a draft DeviceRequest describes the custom power wheelchair being considered.

These relationships help patients understand who can help, what has already been arranged and what questions they may want to ask.

**Code:** `loadSummary()`, `search()` and `readReference()` handle retrieval in `app.js`. `showExplore()` organizes relevant records alongside educational guidance.

### Synthetic patient restoration

The separate `demo.html` page searches the public sandbox at `https://r4.smarthealthit.org` using a permanent synthetic identifier, such as `ALS-DEMO-ARTHUR`. If the patient is missing, it submits the corresponding FHIR transaction bundle from `test-data/` using POST and obtains the new patient ID.

This prepares demonstration data; it does not replace the SMART authorization required by the patient-facing application.

## Requirement 3: SMART workflow and settings

The application uses the [SMART on FHIR JavaScript library](https://docs.smarthealthit.org/client-js/), `fhirclient.js` version 3.0.1.

| Component                    | Implementation                                                                                                                                                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Launch type                  | Patient standalone (sandbox launch type `3`). The selected demo patient's current ID is incorporated into `launchOptions`. The patient context returned through SMART authorization determines which record the app retrieves.                                  |
| FHIR server base URL (`iss`) | `https://launch.smarthealthit.org/v/r4/sim/{encoded launchOptions}/fhir`. The library discovers the authorization and token endpoints using the server's SMART configuration.                                                                                   |
| Client ID                    | `my_web_app`. Identifies the public application; it is not a client secret or an access token.                                                                                                                                                                  |
| Scopes                       | `launch/patient` requests patient context. `openid` and `fhirUser` request authenticated user identity information. Resource-specific read scopes request access to the selected patient's records.                                                             |
| Redirect URI                 | `https://ubhatt6-star.github.io/Smart-App/index.html`. This is the page to which the authorization server returns the browser after approval. It must match the authorized redirect configuration.                                                              |
| Starting authorization       | `launch.html` calls `FHIR.oauth2.authorize()` with the client ID, scopes, issuer and redirect URI. The library discovers the authorization settings, creates a state value and redirects the browser to the sandbox. It uses PKCE when supported by the server. |
| Completing authorization     | After the redirect, `app.js` calls `FHIR.oauth2.ready()`. The library validates the authorization response, exchanges the authorization code for an access token and returns an authenticated SMART client.                                                     |

### Requested resource scopes

The deployed launcher explicitly requests:

- `patient/Patient.read`
- `patient/Condition.read`
- `patient/AllergyIntolerance.read`
- `patient/MedicationRequest.read`
- `patient/Immunization.read`
- `patient/Observation.read`
- `patient/CareTeam.read`
- `patient/Appointment.read`
- `patient/ServiceRequest.read`
- `patient/DeviceUseStatement.read`
- `patient/DeviceRequest.read`

These scopes support the patient's identity, health summary, care team, appointments, referrals and equipment views.

Additional resources listed in Requirement 2 are requested by the application where relevant, but may be unavailable depending on the granted permissions. The app distinguishes retrieval failures from empty results.

### Authorization flow

1. The user selects a synthetic patient.
2. The SMART library initiates authorization.
3. The user signs in through the sandbox and approves the requested permissions.
4. The browser returns to `index.html` with an authorization code.
5. The library exchanges the code for an access token. When PKCE is used, the original code verifier helps protect this exchange.
6. The authenticated client attaches the access token to FHIR requests. `client.patient.id` identifies the patient whose records are retrieved.
7. The retrieved information populates the dashboard and its subpages.

## Requirement 4: Accurate and understandable information

- **Patient-centered presentation:** The wheelchair journey combines educational guidance, relevant care team members and suggested questions. Contact buttons lead directly to the corresponding provider's directory card.
- **Accessibility:** Large interaction targets reduce the precision required for navigation. Desktop users can explore the journey in a split-screen layout, while mobile users can select topics from a dropdown.
- **Missing information:** Missing values display **Not recorded**. An empty allergy section means no allergy records were returned; it does not establish that the patient has no allergies.
- **Request failures:** The app distinguishes **No records found**, **Unable to retrieve records** and **Some records could not be retrieved**.
- **Clinical interpretation:** A referral is not a scheduled appointment, and a draft equipment proposal is not confirmation of an order, insurance approval or delivery. The wheelchair journey is not necessarily linear and does not determine clinical progress.

Patients should consult their care team for individual clinical guidance.

## Requirement 5: Responsible development

- **Synthetic data:** All three demonstration patients were created for this project. The public sandbox and sharing service must not be used with real patient information.
- **Secret protection:** The app is a public client without a client secret. Access tokens are obtained during authorization rather than embedded in the source code. The SMART library manages browser session storage, and signing out clears the local session. Access tokens are not included in the exported summary. Credentials and tokens must not be exposed in the repository or recording.
- **Read-only access:** The authenticated application does not modify the EHR. The separate demo preparation page creates synthetic records only when needed.
- **Sharing security:** Summaries are encrypted in the browser using AES-256-GCM before upload to `api.vaxx.link`. The decryption key is included in the sharing link's URL fragment. Anyone possessing the complete link may be able to access the summary.

**Implementation limitations:** Appointment booking, messaging and EHR updates are not supported. Self-reported equipment is temporary and does not persist to the FHIR server. Record availability depends on the sandbox and granted permissions. Production use would require additional privacy, security, accessibility and clinical validation, including appropriate hosting and sharing access controls.

## Requirement 6: Kill the Clipboard

When an ALS patient visits a new healthcare setting, their diagnosis and medication list alone may not describe their daily care needs. Professionals may also need to know how the patient transfers, what respiratory equipment they use, how they receive nutrition and how they prefer to communicate.

**Share My Records** extends the starter app's sharing functionality to consolidate these details into an IPS-style FHIR document.

For example, Calvin's summary can communicate his wheelchair use, transfer assistance, noninvasive ventilation, feeding tube and eye-gaze communication device.

The user can preview the summary, confirm sharing, generate a SMART Health Link and QR code, and open the recipient's view.

`ipsBundle()` assembles the FHIR document in the browser. `createHealthLink()` encrypts it, uploads the encrypted document to the public demonstration service and generates the sharing link and QR code.

Sharing this summary may reduce the burden of repeatedly recalling and entering medical information when patients encounter new healthcare professionals.

Formal IPS conformance has not been validated. Production improvements would include validated IPS generation, link expiration and additional access controls.

## Key files

| File          | Purpose                                                               |
| ------------- | --------------------------------------------------------------------- |
| `demo.html`   | Synthetic patient selection and restoration                           |
| `launch.html` | SMART authorization and launch settings                               |
| `index.html`  | Application interface and OAuth redirect target                       |
| `app.js`      | FHIR retrieval, reference matching, page rendering and record sharing |
| `style.css`   | Responsive layout and visual accessibility                            |
| `test-data/`  | Three synthetic FHIR transaction bundles                              |
| `.nojekyll`   | Static GitHub Pages hosting                                           |

## References

- [Your ALS Guide — Wheelchair resources](https://www.youralsguide.com/)
- [ALS Association — Medical Information Packet](https://www.als.org/sites/default/files/2022-04/ALS_Medical-Information-Packet.pdf)
- [HL7 FHIR R4](https://hl7.org/fhir/R4/)
- [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/)
- [SMART JavaScript Client Library](https://docs.smarthealthit.org/client-js/)
- [HL7 International Patient Summary](https://hl7.org/fhir/uv/ips/)
- [SMART Health Links](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html)
