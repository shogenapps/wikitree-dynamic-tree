/*
 * 3D Family Network: loading the profiles, finding the links between them and sorting them into connected groups.
 */

export const APP_ID = "FamilyNetwork3D";
// WikiTree+ finds the people of a place or a surname in one request. Its rules (Help:WikiTree_Plus_API): make few, large
// requests, never two at once.
const WT_PLUS_SEARCH = `https://plus.wikitree.com/function/WTWebProfileSearch/${APP_ID}.json`;
export const MAX_PEOPLE = 8000; // a search that finds more people than this is not loaded at all, to spare the server
const KEYS_PER_REQUEST = 500; // getPeople takes 1000, but with the biographies that can take 40 seconds
const REQUESTS_AT_ONCE = 3; // to WikiTree, not WikiTree+
const NUCLEAR_LIMIT = 1000; // the most relatives getPeople returns at once
const MAX_NUCLEAR_PAGES = 5;
const FEW_DEGREES = 3; // up to this many degrees, the relatives usually fit in one request, with all their details

const PROFILE_FIELDS = [
    "Id",
    "Name",
    "FirstName",
    "MiddleName",
    "RealName",
    "LastNameAtBirth",
    "LastNameCurrent",
    "LastNameOther",
    "BirthDate",
    "BirthLocation",
    "DeathDate",
    "DeathLocation",
    "Father",
    "Mother",
    "Gender",
    "Spouses",
    "Bio",
].join(",");

/** WikiTree IDs are written with spaces or underscores, and with or without a capital. */
export function normaliseId(id) {
    const s = String(id || "")
        .trim()
        .replace(/\s+/g, "_")
        .normalize("NFC");
    return s.charAt(0).toUpperCase() + s.slice(1);
}

export function displayName(p) {
    const first = p.FirstName || p.RealName || "";
    return [first, p.MiddleName, p.LastNameAtBirth || p.LastNameCurrent].filter(Boolean).join(" ") || p.Name;
}

/** A WikiTree date without its unknown parts: "1742-00-00" is "1742", and "0000-00-00" is empty. */
export function dateText(date) {
    return String(date || "")
        .replace(/^0000.*/, "")
        .replace(/(-00)+$/, "");
}

function yearOf(date) {
    return Number(String(date || "").slice(0, 4)) || 0;
}

/** Something to tell the person using the app, rather than a fault. */
export class SearchError extends Error {}

/**
 * "18", "17-19", "17, 18", "18th", "1700s" or "1650-1820" as century numbers, sorted.
 * As in WikiTree+, the 18th century is 1700 to 1799.
 */
export function parseCenturies(text) {
    const centuries = new Set();
    const ranges = String(text || "")
        .toLowerCase()
        .replace(/\s*(?:-|–|—|\bto\b)\s*/g, "-")
        .split(/[\s,;]+/)
        .filter(Boolean);
    for (const range of ranges) {
        const ends = range.split("-").map((end) => {
            const [, digits, suffix] = end.match(/^(\d{1,4})(st|nd|rd|th|s)?$/) || [];
            const number = Number(digits);
            const isYear = number >= 100;
            return { century: isYear ? Math.floor(number / 100) + 1 : number, isYear, number, suffix };
        });
        const first = ends[0].century;
        const end = ends[ends.length - 1];
        // 1700-1800 is only the 18th century.
        const upToHundred = end.isYear && !end.suffix && end.number % 100 === 0 && end.century > first;
        const last = end.century - (upToHundred ? 1 : 0);
        if (ends.length > 2 || !(first >= 1 && last >= first && last <= 21)) {
            throw new SearchError(`“${range}” isn't a century. Type centuries like 18, 17-19 or 1700s.`);
        }
        for (let century = first; century <= last; century++) centuries.add(century);
    }
    return [...centuries].sort((a, b) => a - b);
}

/** A WikiTree+ query for the people who match all of these that are given, in any of the centuries. */
function wtPlusQuery({ place, surname, category }, centuries) {
    const terms = (fields, text) => {
        const value = text.replaceAll('"', " ").trim();
        return value ? fields.map((field) => `${field}="${value}"`) : [""];
    };
    const surnames = terms(["LastNameAtBirth", "CurrentLastName", "LastNameOther"], surname);
    const places = terms(["BirthLocation", "DeathLocation"], place);
    // WikiTree+ has no parentheses, so every combination is written out.
    // WikiTree+ only recognises the names of categories as WikiTree stores them: with underscores and a capital.
    const name = category
        .replace(/^\s*category\s*:/i, "")
        .trim()
        .replace(/[\s_]+/g, "_");
    const [inCategory] = terms(["CategoryFull"], name.charAt(0).toUpperCase() + name.slice(1));
    const times = centuries.length ? centuries.map((century) => `${century}Cen`) : [""];
    return times
        .flatMap((t) => surnames.flatMap((s) => places.map((p) => [inCategory, t, s, p].filter(Boolean).join(" "))))
        .join(" OR ");
}

const FILE_FORMAT = "3D Family Network";

export class NetworkData {
    /**
     * Reads a file made by toFile.
     * @returns {{data: NetworkData, search: object, shownGroups: string[]}}
     */
    static fromFile(text) {
        let file = null;
        try {
            file = JSON.parse(text);
        } catch {
            // Not JSON at all: the same message as for another app's file.
        }
        if (file?.format !== FILE_FORMAT || !Array.isArray(file.people)) {
            throw new Error("That isn't a file saved by the 3D Family Network.");
        }
        const data = new NetworkData();
        data.addPeople(file.people);
        data.truncated = Boolean(file.truncated);
        data.dataDate = String(file.dataDate || "");
        data.savedDate = String(file.saved || "").slice(0, 10);
        for (const id of file.searched || []) if (data.byName.has(id)) data.searched.add(data.byName.get(id));
        data.build();
        const shownGroups = (file.shownGroups || []).filter((name) => data.groups.has(name));
        return { data, search: file.search || {}, shownGroups };
    }

    /** Everything needed to show the results again without asking WikiTree. */
    toFile(search, shownGroups) {
        return JSON.stringify({
            format: FILE_FORMAT,
            saved: new Date().toISOString(),
            search,
            shownGroups,
            truncated: this.truncated,
            dataDate: this.dataDate,
            searched: [...this.searched].map((p) => normaliseId(p.Name)),
            // What build() adds is left out, since it's worked out again.
            people: [...this.people.values()].map(({ group, year, yearEstimated, ...profile }) => profile),
        });
    }

    /**
     * @param {(message: string) => void} onStatus told how the loading is going
     * @param {AbortSignal} signal aborts the loading
     */
    constructor(onStatus, signal) {
        this.onStatus = onStatus;
        this.signal = signal;
        this.people = new Map(); // Id => profile
        this.byName = new Map(); // normalised WikiTree ID => profile
        this.links = new Map(); // "Id|Id" => {source, target, type}
        this.groups = new Map(); // WikiTree ID of the group's first person => [profile]
        this.searched = new Set(); // the profiles whose IDs were asked for
        this.truncated = false;
        this.dataDate = ""; // how old the WikiTree+ data is, if it was used
        this.savedDate = ""; // when the file was saved, if this came from one
    }

    async request(params) {
        const data = await WikiTreeAPI.postToAPI({ appId: APP_ID, ...params }, this.signal);
        const result = data?.[0];
        if (!result) throw new Error("Unexpected answer from WikiTree.");
        if (typeof result.status === "string" && result.status && !result.people && !result.matches) {
            throw new Error(result.status);
        }
        return result;
    }

    addPeople(profiles) {
        for (const profile of profiles) {
            // Private profiles come without a Name: nothing to show.
            if (!profile?.Name || !(Number(profile.Id) > 0) || this.people.has(Number(profile.Id))) continue;
            profile.Id = Number(profile.Id);
            this.people.set(profile.Id, profile);
            this.byName.set(normaliseId(profile.Name), profile);
        }
    }

    /**
     * Everyone born or who died at a place, with a surname (at birth or later), and in a category: whichever of these
     * are given. If centuries are given too, only the people born or who died in them.
     */
    async loadSearch(search) {
        const centuries = parseCenturies(search.centuries);
        this.onStatus("Searching WikiTree+…");
        const query = new URLSearchParams({ Query: wtPlusQuery(search, centuries), MaxProfiles: MAX_PEOPLE });
        const response = await fetch(`${WT_PLUS_SEARCH}?${query}`, { signal: this.signal });
        if (response.status === 429) {
            throw new Error("WikiTree+ is blocking your network. Open https://plus.wikitree.com to see what to do.");
        }
        if (!response.ok) throw new Error(`WikiTree+ answered with error ${response.status}.`);
        const { response: result, debug } = await response.json();
        if (result?.error) throw new Error(result.error);
        if (result?.more) {
            // Only the numbers of the people have been fetched so far, which is no trouble. Their profiles would be.
            const total = Number(result.searchLog?.match(/(?:Result|Cached): (\d+)\s*$/)?.[1]) || 0;
            const count = total > MAX_PEOPLE ? total : `more than ${MAX_PEOPLE.toLocaleString("en")}`;
            const narrower = [
                !search.place && "a place",
                !search.surname && "a surname",
                !centuries.length && "a century",
            ];
            const advice = narrower.filter(Boolean).join(" or ");
            throw new SearchError(
                `That search finds ${count.toLocaleString("en")} people, which is too many to load. ` +
                    `Please ${advice ? `add ${advice}` : "choose a smaller place or fewer centuries"} and go again.`
            );
        }
        if (!result?.profiles?.length) {
            const advice = search.category
                ? " Choose the category from the list that appears as you type, since its name has to be exact. " +
                  "A category that only contains other categories has nobody in it."
                : "";
            throw new SearchError(`Nobody was found.${advice}`);
        }
        this.dataDate = debug?.dataDate || "";
        await this.loadPeople(result.profiles);
    }

    /** The people listed and their relatives up to `degrees` degrees away, in every direction (as in CC3). */
    async loadIds(ids, degrees) {
        // Asking for many relatives with all their details is slow, so then only their numbers are asked for first.
        const inOneGo = degrees <= FEW_DEGREES;
        const found = new Set();
        this.truncated = true;
        for (let page = 0; page < MAX_NUCLEAR_PAGES; page++) {
            this.onStatus(`Finding relatives… ${found.size ? found.size.toLocaleString("en") : ""}`);
            const before = found.size;
            const result = await this.request({
                action: "getPeople",
                keys: ids.join(","),
                fields: inOneGo ? PROFILE_FIELDS : "Id",
                nuclear: degrees,
                limit: NUCLEAR_LIMIT,
                start: page * NUCLEAR_LIMIT,
            });
            const people = Object.values(result.people || {});
            // Private people have negative numbers.
            for (const { Id } of people) if (Number(Id) > 0) found.add(Number(Id));
            if (inOneGo) this.addPeople(people);
            // A page can hold fewer people than its limit when there are more to come; the status tells.
            if (!/^Maximum number/i.test(result.status || "") || found.size === before) {
                this.truncated = false;
                break;
            }
        }
        if (!inOneGo) await this.loadPeople([...found]);
        for (const id of ids) if (this.byName.has(id)) this.searched.add(this.byName.get(id));
    }

    /** Loads the profiles with these numbers, a few requests at a time. */
    async loadPeople(ids) {
        const batches = [];
        for (let i = 0; i < ids.length; i += KEYS_PER_REQUEST) batches.push(ids.slice(i, i + KEYS_PER_REQUEST));
        let done = 0;
        const report = () =>
            this.onStatus(`Loading profiles: ${done.toLocaleString("en")} of ${ids.length.toLocaleString("en")}…`);
        const worker = async () => {
            while (batches.length) {
                const keys = batches.shift();
                try {
                    const result = await this.request({
                        action: "getPeople",
                        keys: keys.join(","),
                        fields: PROFILE_FIELDS,
                        limit: KEYS_PER_REQUEST,
                    });
                    this.addPeople(Object.values(result.people || {}));
                } catch (error) {
                    batches.length = 0; // so that the other workers stop too
                    throw error;
                }
                done += keys.length;
                report();
            }
        };
        report();
        await Promise.all(Array.from({ length: Math.min(REQUESTS_AT_ONCE, batches.length) }, worker));
    }

    /** Works out the links, the groups and the years, once everyone is loaded. */
    build() {
        for (const person of this.people.values()) {
            const father = this.people.get(Number(person.Father));
            const mother = this.people.get(Number(person.Mother));
            if (father) this.addLink(father, person, "parent");
            if (mother) this.addLink(mother, person, "parent");
            if (father && mother) this.addLink(father, mother, "spouse");
            for (const s of Object.values(person.Spouses || {})) {
                const spouse = this.people.get(Number(s.Id));
                if (spouse) this.addLink(person, spouse, "spouse");
            }
        }
        this.buildGroups();
        this.addBiographyLinks();
        this.computeYears();
    }

    /** One link per pair: the first one found is kept, so a biography link never hides a family one. */
    addLink(a, b, type) {
        if (a === b) return;
        const key = a.Id < b.Id ? `${a.Id}|${b.Id}` : `${b.Id}|${a.Id}`;
        if (!this.links.has(key)) this.links.set(key, { source: a, target: b, type });
    }

    /** Groups of people connected by family links (biography links don't join groups). */
    buildGroups() {
        const neighbours = new Map();
        const join = (a, b) => {
            if (!neighbours.has(a)) neighbours.set(a, []);
            neighbours.get(a).push(b);
        };
        for (const { source, target } of this.links.values()) {
            join(source, target);
            join(target, source);
        }
        const found = [];
        for (const first of this.people.values()) {
            if (first.group || !neighbours.has(first)) continue;
            const members = [first];
            first.group = first.Name;
            for (let i = 0; i < members.length; i++) {
                for (const next of neighbours.get(members[i])) {
                    if (next.group) continue;
                    next.group = first.Name;
                    members.push(next);
                }
            }
            found.push([first.Name, members]);
        }
        this.groups = new Map(found.sort((a, b) => b[1].length - a[1].length));
    }

    /**
     * What to call each group (the person searched for, or else the commonest surname, how many others there are, and
     * the years), and its earliest person, if anyone in it has a date.
     * @returns {Map<string, {label: string, size: number, earliest: ?object, year: number}>} by the WikiTree ID of the
     *   group's first person
     */
    groupInfo() {
        const info = new Map();
        const labels = new Map();
        const uses = new Map();
        for (const [name, members] of this.groups) {
            const label = this.groupLabel(members);
            labels.set(name, label);
            uses.set(label, (uses.get(label) || 0) + 1);
        }
        for (const [name, members] of this.groups) {
            const label = labels.get(name);
            let earliest = null;
            let year = Infinity;
            for (const p of members) {
                const own = yearOf(p.BirthDate) || yearOf(p.DeathDate);
                if (own && own < year) {
                    earliest = p;
                    year = own;
                }
            }
            info.set(name, {
                label: uses.get(label) > 1 ? `${label} (${name})` : label,
                size: members.length,
                earliest,
                year,
            });
        }
        return info;
    }

    groupLabel(members) {
        const searched = members.filter((p) => this.searched.has(p));
        if (searched.length) {
            const others = searched.length > 1 ? ` + ${searched.length - 1} more` : "";
            return `${displayName(searched[0])} (${searched[0].Name})${others}`;
        }
        const surnames = new Map();
        let from = Infinity;
        let to = 0;
        for (const p of members) {
            const surname = p.LastNameAtBirth || p.LastNameCurrent;
            if (surname) surnames.set(surname, (surnames.get(surname) || 0) + 1);
            for (const year of [yearOf(p.BirthDate), yearOf(p.DeathDate)].filter(Boolean)) {
                from = Math.min(from, year);
                to = Math.max(to, year);
            }
        }
        const [surname] = [...surnames].sort((a, b) => b[1] - a[1])[0] || [members[0].Name];
        const others = surnames.size - 1;
        const names = others > 0 ? `${surname} and ${others} other ${others === 1 ? "surname" : "surnames"}` : surname;
        if (!to) return names;
        return `${names}, ${from === to ? from : `${from}–${to}`}`;
    }

    /** [[Smith-12]] or [[Smith-12|John Smith]] in a biography, if that person was loaded too. */
    addBiographyLinks() {
        const pattern = /\[\[\s*([^[\]|#]+?-\d+)\s*(?:\|[^\]]*)?\]\]/g;
        for (const person of this.people.values()) {
            for (const match of String(person.bio || "").matchAll(pattern)) {
                const target = this.byName.get(normaliseId(match[1]));
                if (target) this.addLink(person, target, "bio");
            }
        }
    }

    /** Birth year; else 30 years before death; else estimated from the nearest relatives. */
    computeYears() {
        for (const p of this.people.values()) {
            p.year = yearOf(p.BirthDate) || (yearOf(p.DeathDate) ? yearOf(p.DeathDate) - 30 : 0);
            p.yearEstimated = !yearOf(p.BirthDate);
        }
        const family = [...this.links.values()].filter((l) => l.type !== "bio");
        for (let changed = true; changed; ) {
            changed = false;
            for (const { source, target, type } of family) {
                const gap = type === "parent" ? 30 : 0;
                if (!source.year && target.year) source.year = target.year - gap;
                else if (!target.year && source.year) target.year = source.year + gap;
                else continue;
                changed = true;
            }
        }
    }

    /**
     * The people and links to draw for some groups. With `bioLinks`, that includes the biography links, and the people
     * outside the groups at the other end of them.
     */
    graphOf(groupNames, bioLinks) {
        const wanted = new Set(groupNames);
        const people = new Set([...wanted].flatMap((name) => this.groups.get(name)));
        const links = [...this.links.values()].filter(
            (l) => (bioLinks || l.type !== "bio") && (wanted.has(l.source.group) || wanted.has(l.target.group))
        );
        for (const { source, target } of links) people.add(source).add(target);

        const years = [...people].map((p) => p.year).filter(Boolean);
        const middle = years.length ? years.sort((a, b) => a - b)[years.length >> 1] : 1800;
        const index = new Map();
        const nodes = [...people].map((profile, i) => {
            index.set(profile, i);
            return { profile, year: profile.year || middle };
        });
        return {
            groupCount: wanted.size,
            nodes,
            links: links.map((l) => ({ source: index.get(l.source), target: index.get(l.target), type: l.type })),
        };
    }
}
