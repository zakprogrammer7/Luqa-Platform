# QRTA Assignment Organizer

This Edge/Chrome extension connects the Angular student page to the existing signed-in QRTA and OneDrive tabs. It does not collect or store passwords, cookies, or access tokens. File contents stay in memory while the import runs.

## Install

1. In Edge, open `edge://extensions`; in Chrome, open `chrome://extensions`.
2. Enable Developer mode and choose **Load unpacked**.
3. Select this `browser-extension` folder.
4. After installing or updating the extension, click **Reload** on its card, then reload the Angular app, every open QRTA course overview tab, and the signed-in OneDrive tab.
5. In the Angular student page, choose **Download files to Drive**. The documents are collected and shown as a folder structure inside a folder named after the student, with each document directly in its standard's folder. When the upload finishes, the app fills the assessment form for that student, links each standard to its evidence, and adds it to the student's folder. Edit it, then choose **Upload to Drive**; only then is anything created in OneDrive.

The extension requires the course overview tabs and OneDrive tab to remain open and signed in. Course ids differ per user, so any open tab whose address starts with `https://learn.eqrta.edu.jo/course/overview.php?id=` is used. Those tabs are handled one at a time. It collects every submitted file, of any type, up to 40 MB each. The table `QRTA_TASKS` in `standards.js` links each assignment to its standards and is the only place to change that link: the assignment title decides, then the file name. Files that match nothing are listed as unclassified in the review page and are not uploaded until a standard is chosen; files that could not be downloaded are listed with the reason. Each document is filed under `معايير المعلمين` in the folder of every standard it serves (indicator folders are named by number), creates the folder for every standard (even ones with no document yet), reuses an existing folder that starts with the same standard number, and replaces files with the same name already present in the destination folder. Assignment progress, elapsed time, and completion status are shown in the Angular page; failures are reported there as well.

After the upload, the extension creates view-only links that open for anyone who has them: one for `معايير المعلمين`, one for the student's folder, and one for each standard's evidence. The app writes them in the assessment form and saves the `معايير المعلمين` link as the student's files folder link. It never creates edit links. If the organization refuses such links, the app says so and keeps the student's old link. `SHARE_AUDIENCE` in the app's `drive-plan.model.ts` chooses who the links open for.

The **Professional Development Evaluation 2026** form also uploads its generated Word document to the root of `معايير المعلمين`, while retaining the existing local download. A document with the same name already there is replaced. This upload is limited to 15 MB.

The assignment import reports progress as assignment submissions are collected and files are uploaded. The elapsed time is measured; the remaining-time value is an estimate based on completed work. **Stop import** cancels Moodle downloads immediately and stops before the next file; an upload already underway in OneDrive may finish first.

The importer reads assignment links from each open course overview tab instead of a fixed course id. If the Angular app is hosted on another origin, add that origin to the app content-script match and host-permission entries in `manifest.json`.
