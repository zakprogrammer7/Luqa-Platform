export const SHARE_AUDIENCE = 'anyone';
/** The keys of the two folder links; every other key is a standard's code. */
const STANDARDS_LINK = 'standards';
const MAIN_LINK = 'main';
const NAME_LIMIT = 100;
export function cleanFolderName(name, limit = NAME_LIMIT) {
    return name
        .replace(/[\\/:*?"<>|#%\u0000-\u001f‎‏‪-‮⁦-⁩]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, limit)
        .replace(/[. ]+$/, '');
}
/** Separates the folder links from the evidence links; null when a folder link is missing. */
export function splitLinks(all) {
    const { [STANDARDS_LINK]: standards, [MAIN_LINK]: main, ...evidence } = all;
    return standards && main ? { standards, main, evidence } : null;
}
/** The folder and document structure to create under the standards folder, editable before upload. */
export class DrivePlan {
    folders = [];
    documents = [];
    /** Every collected file, kept in the list even when it is in no folder. */
    all = [];
    titles = {};
    tasks = {};
    skipped = [];
    nextId = 1;
    static from(collected) {
        const plan = new DrivePlan();
        plan.titles = collected.titles ?? {};
        plan.tasks = collected.tasks ?? {};
        plan.skipped = collected.skipped ?? [];
        plan.all = [...collected.files];
        for (const path of Object.values(collected.standards))
            plan.ensurePath(path);
        for (const file of collected.files) {
            for (const code of file.codes ?? []) {
                const path = collected.standards[code];
                if (!path)
                    continue;
                const folderId = plan.ensurePath(path);
                if (folderId !== null)
                    plan.place(folderId, file);
            }
        }
        return plan;
    }
    /** Folders in display order, each followed by its subfolders. */
    rows() {
        const rows = [];
        const visit = (parentId, depth) => {
            for (const folder of this.childrenOf(parentId)) {
                rows.push({ folder, depth, documents: this.documents.filter((item) => item.folderId === folder.id) });
                visit(folder.id, depth + 1);
            }
        };
        visit(null, 0);
        return rows;
    }
    pathOf(folderId) {
        const path = [];
        let folder = this.folders.find((item) => item.id === folderId);
        while (folder) {
            path.unshift(folder.name);
            const parentId = folder.parentId;
            folder = this.folders.find((item) => item.id === parentId);
        }
        return path;
    }
    rename(folderId, name) {
        const folder = this.folders.find((item) => item.id === folderId);
        const clean = cleanFolderName(name);
        if (!folder || !clean)
            return false;
        if (this.childrenOf(folder.parentId).some((item) => item.id !== folderId && item.name === clean))
            return false;
        folder.name = clean;
        return true;
    }
    addFolder(parentId, name) {
        const siblings = this.childrenOf(parentId).map((item) => item.name);
        const folder = { id: this.nextId++, parentId, name: unused(cleanFolderName(name), siblings) };
        this.folders.push(folder);
        return folder;
    }
    /** Removes a folder together with its subfolders and the documents placed in them. */
    removeFolder(folderId) {
        for (const child of this.childrenOf(folderId))
            this.removeFolder(child.id);
        this.documents = this.documents.filter((item) => item.folderId !== folderId);
        this.folders = this.folders.filter((item) => item.id !== folderId);
    }
    moveDocument(documentId, folderId) {
        const document = this.documents.find((item) => item.id === documentId);
        if (!document || document.folderId === folderId)
            return;
        this.removeDocument(documentId);
        this.place(folderId, document.source);
    }
    /** The folders a submission can be filed in, grouped by standard group. */
    targetGroups() {
        const describe = (folder) => {
            const [, code = '', rest = folder.name] = /^(\d(?:\.\d+)*)(?:\s+|$)(.*)$/.exec(folder.name) ?? [];
            return { id: folder.id, code, label: rest || this.titles[code] || '' };
        };
        const rows = this.rows();
        return rows
            .filter((row) => row.depth === 1)
            .map(({ folder }) => {
            const below = rows.filter((row) => row.depth > 1 && this.isInside(row.folder, folder.id));
            const items = (below.length ? below.map((row) => row.folder) : [folder])
                .map(describe)
                .map((item) => ({ ...item, search: `${item.code} ${item.label}` }));
            const { code, label } = describe(folder);
            return { code, label, items };
        });
    }
    /** Every collected file once, in the order it was collected. */
    sources() {
        return this.all;
    }
    /** The ids of the folders above this one, nearest first. */
    ancestorsOf(folderId) {
        const ids = [];
        let parentId = this.folders.find((item) => item.id === folderId)?.parentId ?? null;
        while (parentId !== null) {
            ids.push(parentId);
            parentId = this.folders.find((item) => item.id === parentId)?.parentId ?? null;
        }
        return ids;
    }
    /** The folders that hold this submission. */
    targetsOf(source) {
        return [...new Set(this.documents.filter((item) => item.source === source).map((item) => item.folderId))];
    }
    /** Files the submission in exactly these folders; an empty list takes it out of all of them. */
    setTargets(source, targets) {
        const current = this.targetsOf(source);
        for (const id of targets.filter((target) => !current.includes(target))) {
            this.place(id, source);
        }
        for (const item of this.documents.filter((entry) => entry.source === source)) {
            if (targets.includes(item.folderId))
                continue;
            this.removeDocument(item.id);
        }
    }
    /** Adds the submission of a document to a folder; with `move`, takes it out of where it was. */
    dropDocument(documentId, folderId, move) {
        const document = this.documents.find((item) => item.id === documentId);
        const folder = this.folders.find((item) => item.id === folderId);
        if (!document || !folder)
            return;
        const current = this.targetsOf(document.source);
        const kept = move ? current.filter((id) => id !== document.folderId) : current;
        this.setTargets(document.source, [...new Set([...kept, folder.id])]);
    }
    isInside(folder, ancestorId) {
        let parentId = folder.parentId;
        while (parentId !== null) {
            if (parentId === ancestorId)
                return true;
            parentId = this.folders.find((item) => item.id === parentId)?.parentId ?? null;
        }
        return false;
    }
    removeDocument(documentId) {
        this.documents = this.documents.filter((item) => item.id !== documentId);
    }
    /** Everything goes inside a folder named after the student. */
    toUpload(studentName) {
        const student = cleanFolderName(studentName);
        const inStudent = (path) => (student ? [student, ...path] : path);
        return {
            folders: this.rows().map((row) => inStudent(this.pathOf(row.folder.id))),
            files: this.documents.map((item) => ({
                name: item.name,
                base64: item.source.base64,
                path: inStudent(this.pathOf(item.folderId)),
            })),
            share: {
                audience: SHARE_AUDIENCE,
                items: [
                    { key: STANDARDS_LINK, path: [], isFile: false },
                    { key: MAIN_LINK, path: inStudent([]), isFile: false },
                    ...this.evidence().map((item) => ({ ...item, path: inStudent(item.path) })),
                ],
            },
        };
    }
    /**
     * What each standard links to in the assessment form: its only document or, when it holds
     * several, its folder. Standards without documents have none.
     */
    evidence() {
        return this.folders.filter((folder) => /^\d+\.\d+\.\d+$/.test(folder.name)).flatMap((folder) => {
            const documents = this.documents.filter((item) => item.folderId === folder.id);
            if (!documents.length)
                return [];
            const path = this.pathOf(folder.id);
            return documents.length === 1
                ? [{ key: folder.name, path: [...path, documents[0].name], isFile: true }]
                : [{ key: folder.name, path, isFile: false }];
        });
    }
    childrenOf(parentId) {
        return this.folders
            .filter((item) => item.parentId === parentId)
            .sort((left, right) => left.name.localeCompare(right.name, 'ar', { numeric: true }));
    }
    ensurePath(path) {
        let parentId = null;
        for (const name of path) {
            const existing = this.folders.find((item) => item.parentId === parentId && item.name === name);
            parentId = existing ? existing.id : this.addFolder(parentId, name).id;
        }
        return parentId;
    }
    place(folderId, source) {
        const inFolder = this.documents.filter((item) => item.folderId === folderId);
        if (inFolder.some((item) => item.source === source))
            return;
        // Two different submissions can share a file name; neither may overwrite the other.
        const dot = source.name.lastIndexOf('.');
        const base = dot > 0 ? source.name.slice(0, dot) : source.name;
        const extension = source.name.slice(base.length);
        const taken = inFolder.filter((item) => item.name.endsWith(extension))
            .map((item) => item.name.slice(0, item.name.length - extension.length));
        const name = unused(base, taken) + extension;
        this.documents.push({ id: this.nextId++, folderId, name, source });
    }
}
function unused(name, taken) {
    let candidate = name;
    for (let number = 2; taken.includes(candidate); number++)
        candidate = `${name} (${number})`;
    return candidate;
}
