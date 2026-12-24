/*
 * 3D Family Network
 *
 * Loads the people of a place, of a surname, of a category, or around a list of WikiTree IDs, sorts them into groups connected by
 * family links, and draws a group in 3D, with time as the vertical axis.
 *
 * Based on WT3DTree ("WikiTree One Place Network"), written by Pierre Frappé to study the families of
 * Wambrechies.
 */

import { suggestCategories } from "./family_network_3d_categories.js";
import {
    APP_ID,
    MAX_PEOPLE,
    NetworkData,
    SearchError,
    dateText,
    displayName,
    normaliseId,
} from "./family_network_3d_data.js";
import { NetworkScene, LINK_COLOURS, loadThree } from "./family_network_3d_scene.js";
import { exportData, toJson, toWikitable, downloadSheet } from "./family_network_3d_export.js";

const DEGREES = 3; // how far from the listed IDs to look for relatives, unless another number is chosen
const MAX_DEGREES = 5;
// For the dots when several groups are shown: chosen to stay as distinct as possible for colour-blind people too. They
// aren't repeated, since two groups of the same colour would look like one.
const GROUP_COLOURS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const OTHER_COLOUR = "#8a8a8a";
const CHART_MARGIN = 16; // in pixels, as are the next two: the space under the graph
const MIN_CHART_HEIGHT = 480;
const PAGE_HEADER = 78; // the bar that stays at the top of the page
const MAX_IDS = 100; // the most getPeople accepts when it looks for relatives

const TEMPLATE = `
<div class="fn3d">
  <div class="fn3d-head">
    <h2>3D Family Network</h2>
    <button type="button" class="fn3d-help-btn btn btn-secondary btn-sm" title="About this application" aria-label="Help"><b>?</b></button>
    <div class="fn3d-tools">
      <span>
        <button type="button" class="fn3d-clear btn btn-secondary btn-sm" title="Empty the boxes and remove the results">Clear</button>
        <button type="button" class="fn3d-save btn btn-secondary btn-sm" title="Save the results as a file, to load them quickly next time" disabled>Save</button>
        <button type="button" class="fn3d-load btn btn-secondary btn-sm" title="Load a file saved here before">Load</button>
        <input type="file" class="fn3d-file" accept=".json,application/json" hidden />
      </span>
      <span class="fn3d-export">
        Export <select aria-label="Who to export" disabled>
          <option value="shown">the groups shown</option>
          <option value="all">everyone found</option>
        </select>
        <button type="button" class="btn btn-secondary btn-sm" data-export="json" title="Download a JSON file" disabled>JSON</button>
        <button type="button" class="btn btn-secondary btn-sm" data-export="wikitable" title="Copy a table to paste into a WikiTree page" disabled>Wikitable</button>
        <button type="button" class="btn btn-secondary btn-sm" data-export="sheet" title="Download a spreadsheet file" disabled>Sheet</button>
      </span>
    </div>
  </div>
  <p class="fn3d-intro">See how the people of one place, one surname, one category, or a list of profiles are connected.</p>
  <div class="fn3d-help" role="dialog" aria-label="About the 3D Family Network">
    <button type="button" class="fn3d-help-close" title="Close" aria-label="Close">[ x ]</button>
    <h2>About the 3D Family Network</h2>
    <h3>Choosing the people</h3>
    <ul>
      <li><b>Place</b>: people who were born or died there. Several words are searched for together.</li>
      <li><b>Surname</b>: people with that name, at birth or later. Variant spellings aren't included.</li>
      <li><b>Category</b>: the people in that category. Type part of its name, then choose it from the list. People in
        its subcategories aren't included.</li>
      <li><b>Several of these together</b>: only the people who match all of them, such as the people with a surname who
        were born or died in a place.</li>
      <li><b>Centuries</b>: with a place, a surname or a category, only the people born or who died in those centuries. Type one
        century or several: 18, 17-19 or 1700s, for example. People without dates are usually left out.</li>
      <li><b>WikiTree IDs</b>: one or more IDs, separated by commas, and their relatives in every direction, up to
        the number of degrees you choose: 3 degrees is their CC3. Each extra degree can double or triple the number of
        people. Degrees only apply to IDs: the other searches find everyone who matches.
        This is what opens first, for the ID at the top of the page. IDs can't be combined with the other boxes:
        the search uses whichever you typed last, and the other is dimmed.</li>
    </ul>
    <p>The people found are sorted into groups connected by family links, each named after the person you searched
      for, or after its commonest surname (at birth), the number of other surnames, and its years. Click a name to draw only that group, or tick
      several groups to draw them together. The number after each name is how many people are in the group. Groups can
      be sorted by that number, by name, or by the year of their earliest person (point at a name to see who that is). If everyone is in one group, it is
      simply drawn. A large search can take a minute or two. If more than ${MAX_PEOPLE.toLocaleString(
          "en"
      )} people match, nothing is
      loaded, and you'll be asked to narrow the search. A search for relatives stops at about 5000.</p>
    <p>Adding a surname to a place usually gives more, smaller groups. Families are often connected through people with other
      surnames, and those people are then left out. Adding centuries does the same, since parents and children can fall in
 different centuries. To see how the families of a place are connected, search for the
      place alone.</p>
    <p>Places, surnames and categories are looked up in WikiTree+, which is updated once a week, so the newest profiles may be
      missing. The details of the people come from WikiTree itself.</p>
    <h3>Moving around the graph</h3>
    <ul>
      <li><b>Drag</b> to turn it.</li>
      <li><b>Scroll</b> over the graph, pinch, or use the <b>+</b> and <b>−</b> buttons, to zoom. Scrolling zooms
        into whatever is under the pointer, and the graph then turns around that part.</li>
      <li><b>Ctrl (or ⌘) + drag</b>, or drag with the right button, to move it.</li>
      <li><b>Reset</b>, or double-click the background, to go back to the first view.</li>
      <li><b>Click a person</b> to pick out their parents, spouses and children, and to see their details. Click a
        relative's name there to go to them. <b>Double-click</b> a person to bring them to the middle. Click the
        background, or press Esc, to see everyone again.</li>
      <li>Where names would overlap, only the nearest are shown. Zoom in to see more, or click any dot.</li>
    </ul>
    <p>The rings, like those of a tree, show the years, the earliest at the top. People without a birth date are placed 30
      years before their death, or near their relatives. People with more links are drawn a little bigger.</p>
    <p>Teal links are made from links in the biographies. They can lead to people outside the groups shown. Untick
      <b>biography link</b> above the graph to leave them out.</p>
    <p>With one group, the dots are blue for men and pink for women. With several, each of the first ${
        GROUP_COLOURS.length
    } groups has a
      colour of its own, shown beside its name in the list, and everyone else is grey. Click a person to see which group
      they are in.</p>
    <h3>Saving and exporting</h3>
    <ul>
      <li><b>Save</b> keeps all the results in a file on your computer. <b>Load</b> shows them again from that file, without
        searching, so changes made on WikiTree since then aren't included.</li>
      <li><b>JSON</b>, <b>Wikitable</b> and <b>Sheet</b> export the people in the groups shown, or everyone found. The
        wikitable is copied, ready to paste into a profile or a free-space page. Relatives who weren't found by the
        search are left out. JSON and Sheet include the links too.</li>
    </ul>
    <p>This app is based on one written by Pierre Frappé.</p>
    <p>You can drag this box. To close it, double-click it, press Esc, or click the X in the top right corner.</p>
  </div>
  <form class="fn3d-search">
   <div>
    <label class="fn3d-by-place">Place <input name="place" type="text" /></label>
    <label class="fn3d-by-place">Surname <input name="surname" type="text" /></label>
    <label class="fn3d-by-place" title="When they were born or died: 18, 17-19 or 1700s, for example">Centuries <input name="centuries" type="text" placeholder="17-19" /></label>
    <span class="fn3d-by-place fn3d-category"><label>Category <input name="category" type="text" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="fn3d-categories" /></label>
      <ul id="fn3d-categories" class="fn3d-suggestions" role="listbox" aria-label="Categories" hidden></ul></span>
   </div>
   <div>
    <span class="fn3d-or">or</span>
    <label class="fn3d-by-id" title="Separated by commas">WikiTree IDs <input name="ids" type="text" placeholder="Smith-1, Jones-2" /></label>
    <label class="fn3d-by-id fn3d-degrees" title="Relatives in every direction: 3 degrees is the CC3"><select name="degrees">${Array.from(
        { length: MAX_DEGREES },
        (_, i) => `<option${i + 1 === DEGREES ? " selected" : ""}>${i + 1}</option>`
    ).join("")}</select> <span>degrees</span></label>
    <span class="fn3d-search-buttons">
      <button type="submit" class="btn btn-primary btn-sm">Go</button>
      <button type="button" class="fn3d-cancel fn3d-off btn btn-primary btn-sm">Cancel</button>
    </span>
   </div>
  </form>
  <div class="fn3d-status-row">
    <span class="fn3d-status" role="status"></span>
    <span class="fn3d-exported" role="status"></span>
  </div>
  <div class="fn3d-results" hidden>
    <form class="fn3d-find-group"><label>Which group is this ID in? <input type="text" /></label>
      <button type="submit" class="btn btn-secondary btn-sm">Find</button> <span class="fn3d-found" role="status"></span></form>
    <div class="fn3d-groups-intro">Tick the groups to show together, or click a name to show only that one.
      <button type="button" class="fn3d-show-all btn btn-secondary btn-sm">Show all</button>
      <label>Sort by <select class="fn3d-sort">
        <option value="size">number of people</option>
        <option value="name">name</option>
        <option value="earliest">earliest person</option>
      </select></label></div>
    <div class="fn3d-groups"></div>
  </div>
  <div class="fn3d-chart" hidden>
    <div class="fn3d-toolbar">
     <div class="fn3d-key">
      <span><i style="background:${LINK_COLOURS.spouse}"></i> spouse</span>
      <span><i style="background:${LINK_COLOURS.parent}"></i> parent and child</span>
      <label title="Show the links made from links in the biographies"><input type="checkbox" class="fn3d-bio" checked />
        <i style="background:${LINK_COLOURS.bio}"></i> biography link</label>
      <form class="fn3d-find-name"><label>Find a name <input type="search" /></label>
        <button type="submit" class="btn btn-secondary btn-sm">Find</button> <span class="fn3d-found" role="status"></span></form>
      <span class="fn3d-dot-legend"></span>
     </div>
     <div class="fn3d-view-buttons">
      <span class="fn3d-zoom">
        <button type="button" class="btn btn-secondary btn-sm" data-zoom="0.75" title="Zoom in" aria-label="Zoom in">+</button>
        <button type="button" class="btn btn-secondary btn-sm" data-zoom="1.333" title="Zoom out" aria-label="Zoom out">−</button>
        <button type="button" class="btn btn-secondary btn-sm" data-zoom="reset" title="Back to the first view">Reset</button>
      </span>
      <button type="button" class="fn3d-fullscreen btn btn-secondary btn-sm">Full screen</button>
     </div>
    </div>
    <div class="fn3d-graph"></div>
    <div class="fn3d-popup" hidden></div>
  </div>
</div>`;

/** Lower case, without accents or punctuation, as a list of words. */
function words(text) {
    return String(text || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

window.FamilyNetwork3DView = class FamilyNetwork3DView extends View {
    meta() {
        return {
            title: "3D Family Network",
            description:
                "The people of one place, one surname, one category or a list of profiles, sorted into connected groups and drawn " +
                "in 3D with time as the vertical axis.",
            docs: "",
        };
    }

    async init(container_selector, person_id) {
        // The registry calls init again, without close, when Go is pressed for the same view.
        this.close();
        const container = document.querySelector(container_selector);
        container.innerHTML = TEMPLATE;
        this.root = container.querySelector(".fn3d");
        this.addEvents();

        // Start from the person chosen at the top of the page.
        const name = window.wtViewRegistry?.getCurrentWtId() || String(person_id);
        this.$("[name=ids]").value = name;
        await this.search({ ids: name });
    }

    close() {
        this.loading?.abort();
        this.loading = null;
        clearTimeout(this.drawTimer);
        this.scene?.destroy();
        this.scene = null;
        this.data = null;
        this.root = null;
        $(document).off("keyup.fn3d");
        $(window).off("resize.fn3d");
    }

    $(selector) {
        return this.root.querySelector(selector);
    }

    addEvents() {
        const help = $(this.$(".fn3d-help"));
        help.draggable({ cancel: "button" });
        this.$(".fn3d-help-btn").addEventListener("click", () => {
            // Back to its own place, in case it was dragged out of reach.
            if (help.is(":hidden")) help.css({ top: "", left: "" });
            help.slideToggle();
        });
        this.$(".fn3d-help-close").addEventListener("click", () => help.slideUp());
        help.on("dblclick", () => help.slideUp());
        $(document).on("keyup.fn3d", (event) => {
            if (event.key !== "Escape") return;
            help.slideUp();
            if (this.scene?.selected >= 0) this.scene.select(-1);
        });

        $(window).on("resize.fn3d", () => this.fitChart());

        const form = this.$(".fn3d-search");
        const { place, surname, centuries, category, ids, degrees } = form.elements;
        suggestCategories(category, this.$(".fn3d-suggestions"), APP_ID, () => {
            this.typedIds = false;
            this.showDegrees();
        });
        this.typedIds = true;
        form.addEventListener("input", (event) => {
            this.typedIds = event.target === ids || event.target === degrees;
            this.showDegrees();
        });
        form.addEventListener("submit", (event) => {
            event.preventDefault();
            // The boxes that aren't used are emptied, to match the results.
            if (this.usesIds()) {
                place.value = surname.value = centuries.value = category.value = "";
                this.search({ ids: ids.value.trim() });
            } else {
                ids.value = "";
                this.search({
                    place: place.value.trim(),
                    surname: surname.value.trim(),
                    centuries: centuries.value.trim(),
                    category: category.value.trim(),
                });
            }
        });
        this.$(".fn3d-clear").addEventListener("click", () => this.clear());
        this.$(".fn3d-save").addEventListener("click", () => this.save());
        const file = this.$(".fn3d-file");
        this.$(".fn3d-load").addEventListener("click", () => file.click());
        file.addEventListener("change", () => {
            if (file.files[0]) this.loadFile(file.files[0]);
            file.value = ""; // so that the same file can be chosen again
        });
        this.$(".fn3d-export").addEventListener("click", (event) => {
            if (event.target.dataset.export) this.export(event.target.dataset.export);
        });
        this.$(".fn3d-cancel").addEventListener("click", () => this.loading?.abort());
        this.$(".fn3d-groups").addEventListener("click", (event) => {
            if (event.target.matches("button")) this.drawGroups([event.target.parentElement.dataset.group]);
        });
        this.$(".fn3d-groups").addEventListener("change", (event) => {
            this.toggleGroup(event.target.parentElement.dataset.group, event.target.checked);
        });
        this.$(".fn3d-sort").addEventListener("change", () => this.sortGroups());
        this.$(".fn3d-bio").addEventListener("change", () => this.drawGroups(this.shownGroups));
        this.$(".fn3d-show-all").addEventListener("click", () => this.drawGroups(this.data.groups.keys()));
        this.$(".fn3d-find-group").addEventListener("submit", (event) => {
            event.preventDefault();
            this.findGroup(event.target.querySelector("input").value);
        });
        this.$(".fn3d-find-name").addEventListener("submit", (event) => {
            event.preventDefault();
            this.findName(event.target.querySelector("input").value);
        });
        this.$(".fn3d-zoom").addEventListener("click", (event) => {
            const zoom = event.target.closest("button")?.dataset.zoom;
            if (!zoom || !this.scene) return;
            if (zoom === "reset") this.scene.resetView();
            else this.scene.zoom(Number(zoom));
        });
        const chart = this.$(".fn3d-chart");
        this.$(".fn3d-fullscreen").addEventListener("click", () => {
            const change = document.fullscreenElement ? document.exitFullscreen() : chart.requestFullscreen();
            change.catch((error) => this.setStatus(`Full screen isn't possible here: ${error.message}`));
        });
        chart.addEventListener("fullscreenchange", () => {
            const on = document.fullscreenElement === chart;
            chart.querySelector(".fn3d-fullscreen").textContent = on ? "Leave full screen" : "Full screen";
        });
    }

    setStatus(message) {
        this.$(".fn3d-status").textContent = message;
    }

    /** Empties everything, and stops a search that is still running. */
    clear() {
        this.loading?.abort();
        this.loading = null;
        this.clearResults();
        for (const input of this.root.querySelectorAll("input")) input.value = "";
        this.$("[name=degrees]").value = DEGREES;
        this.showDegrees();
        this.$(".fn3d-sort").value = "size";
        this.$(".fn3d-bio").checked = true;
        this.$(".fn3d-cancel").classList.add("fn3d-off");
        this.setStatus("");
        this.$("[name=place]").focus();
    }

    /** Whether to search by IDs or by place, surname and category: whichever was typed last, unless it's empty. */
    usesIds() {
        const filled = (name) => Boolean(this.$(`[name=${name}]`).value.trim());
        return filled("ids") && (this.typedIds || !["place", "surname", "category"].some(filled));
    }

    /** Shows which boxes the search will use: the others are dimmed. The degrees go with the IDs. */
    showDegrees() {
        const byIds = this.usesIds();
        const filled = [...this.root.querySelectorAll(".fn3d-search input[type=text]")].some((i) => i.value.trim());
        for (const label of this.root.querySelectorAll(".fn3d-by-place")) {
            label.classList.toggle("fn3d-unused", filled && byIds);
        }
        for (const label of this.root.querySelectorAll(".fn3d-by-id")) {
            label.classList.toggle("fn3d-unused", filled && !byIds);
        }
        const degrees = this.$(".fn3d-degrees");
        degrees.querySelector("span").textContent =
            degrees.querySelector("select").value === "1" ? "degree" : "degrees";
    }

    /** Looks for the people around a list of IDs, or else those of a place, a surname and a category, or any of these. */
    async search({ ids: idList = "", place = "", surname = "", centuries = "", category = "" }) {
        this.loading?.abort();
        this.showDegrees();
        const ids = idList.split(",").map(normaliseId).filter(Boolean);
        if (!ids.length && !place && !surname && !category) {
            this.setStatus("Type a place, a surname, a category or some WikiTree IDs first.");
            return;
        }
        if (ids.length > MAX_IDS) {
            this.setStatus(`Please list at most ${MAX_IDS} IDs.`);
            return;
        }

        const degrees = Number(this.$("[name=degrees]").value);
        const searchedFor = ids.length ? { ids: ids.join(","), degrees } : { place, surname, centuries, category };
        const loading = (this.loading = new AbortController());
        const current = () => this.loading === loading;
        this.clearResults();
        this.$(".fn3d-cancel").classList.remove("fn3d-off");
        const data = new NetworkData((message) => current() && this.setStatus(message), loading.signal);
        try {
            if (ids.length) await data.loadIds(ids, degrees);
            else await data.loadSearch(searchedFor);
            if (!current() || loading.signal.aborted) return;
            data.build();
            this.searchedFor = searchedFor;
            // Draw the group of the first ID asked for, or else the biggest one.
            const first = ids.length && data.byName.get(ids[0])?.group;
            const group = first || data.groups.keys().next().value;
            await this.showResults(data, group ? [group] : []);
        } catch (error) {
            // A newer search, or another view, has taken over.
            if (!current()) return;
            if (loading.signal.aborted) {
                this.setStatus("Cancelled.");
            } else if (error instanceof SearchError) {
                this.setStatus(error.message);
            } else {
                console.error(error);
                this.setStatus(`Something went wrong: ${error.message}`);
            }
        } finally {
            if (current()) {
                this.loading = null;
                this.$(".fn3d-cancel").classList.add("fn3d-off");
            }
        }
    }

    async showResults(data, groupNames) {
        this.data = data;
        this.showGroups();
        if (groupNames.length) await this.drawGroups(groupNames);
    }

    /** "3D_Family_Network_Wambrechies_2026-12-23_10-15-00", for the files. */
    fileName() {
        const { ids, degrees, place, surname, centuries, category } = this.searchedFor;
        const search = ids
            ? [ids.split(",").slice(0, 3).join("_"), `CC${degrees}`]
            : [category, place, surname, centuries];
        const now = new Date();
        const local = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
        return ["3D_Family_Network", ...search, local.replace("T", "_").replaceAll(":", "-")]
            .filter(Boolean)
            .join("_")
            .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_");
    }

    download(text, name) {
        saveAs(new Blob([text], { type: "application/json" }), name);
    }

    save() {
        this.download(this.data.toFile(this.searchedFor, [...this.shownGroups]), `${this.fileName()}.json`);
    }

    async loadFile(file) {
        let loaded;
        try {
            loaded = NetworkData.fromFile(await file.text());
        } catch (error) {
            // What is on the screen stays there.
            if (this.root) this.setStatus(`${file.name}: ${error.message}`);
            return;
        }
        if (!this.root) return;
        this.clear();
        const { data, search, shownGroups } = loaded;
        const { ids = "", degrees = DEGREES, place = "", surname = "", centuries = "", category = "" } = search;
        for (const [name, value] of Object.entries({ ids, degrees, place, surname, centuries, category })) {
            this.$(`[name=${name}]`).value = value;
        }
        this.searchedFor = search;
        this.showDegrees();
        await this.showResults(data, shownGroups);
    }

    async export(format) {
        const message = this.$(".fn3d-exported");
        const everyone = this.$(".fn3d-export select").value === "all";
        const exported = exportData(this.data, this.groupInfo, everyone ? null : this.shownGroups);
        const count = `${exported.people.length.toLocaleString("en")} ${
            exported.people.length === 1 ? "person" : "people"
        }`;
        if (!exported.people.length) {
            message.textContent = "No groups are shown. Tick a group, or choose “everyone found”.";
        } else if (format === "wikitable") {
            try {
                await navigator.clipboard.writeText(toWikitable(exported));
                message.textContent = `Wikitable of ${count} copied. Paste it into a WikiTree page.`;
            } catch (error) {
                message.textContent = `The wikitable couldn't be copied: ${error.message}`;
            }
        } else {
            // Not the name of a saved file, which is JSON too, but which only Load can use.
            if (format === "json") this.download(toJson(exported, this.searchedFor), `${this.fileName()}_export.json`);
            else downloadSheet(exported, `${this.fileName()}.xlsx`);
            message.textContent = `${count} exported.`;
        }
    }

    clearResults() {
        this.$(".fn3d-save").disabled = true;
        for (const control of this.$(".fn3d-export").children) control.disabled = true;
        this.$(".fn3d-exported").textContent = "";
        clearTimeout(this.drawTimer);
        this.scene?.destroy();
        this.scene = null;
        this.data = null;
        this.$(".fn3d-results").hidden = true;
        this.$(".fn3d-chart").hidden = true;
        this.$(".fn3d-popup").hidden = true;
        for (const found of this.root.querySelectorAll(".fn3d-found")) found.textContent = "";
    }

    showGroups() {
        const { people, links, groups, truncated, dataDate, savedDate } = this.data;
        const alone = [...people.values()].filter((p) => !p.group).length;
        const count = (n, one, many) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
        let message = `${count(people.size, "person", "people")}, ${count(links.size, "link", "links")}, `;
        message += count(groups.size, "connected group", "connected groups");
        if (alone) message += `; ${count(alone, "person isn't", "people aren't")} connected to anyone else here`;
        message += ".";
        if (truncated) message += " There were too many people to load them all.";
        if (dataDate) message += ` Profiles added since ${dataDate} may be missing.`;
        if (savedDate) message += ` Loaded from a file saved on ${savedDate}.`;
        this.setStatus(message);

        // Nothing to choose from, and nothing to look for, if everyone is in one group.
        const oneGroup = groups.size === 1 && !alone;
        this.groupInfo = this.data.groupInfo();
        this.groupColours = new Map(); // of the groups shown
        this.shownGroups = new Set();
        const list = this.$(".fn3d-groups");
        list.replaceChildren();
        for (const [name, { label, size, earliest, year }] of this.groupInfo) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.title = earliest ? `Earliest: ${displayName(earliest)} (${earliest.Name}), ${year}` : "No dates";
            const tick = document.createElement("input");
            tick.type = "checkbox";
            tick.ariaLabel = `Show ${label}`;
            const dot = document.createElement("b");
            dot.className = "fn3d-dot";
            dot.classList.add("fn3d-off");
            const count = document.createElement("small");
            count.textContent = size.toLocaleString("en");
            count.title = `${size} people`;
            const group = document.createElement("span");
            group.className = "fn3d-group";
            group.dataset.group = name;
            group.append(tick, dot, button, count);
            list.append(group);
        }
        this.sortGroups();
        this.$(".fn3d-results").hidden = !people.size || oneGroup;
        this.$(".fn3d-save").disabled = !people.size;
        for (const control of this.$(".fn3d-export").children) control.disabled = !people.size;
        const who = this.$(".fn3d-export select");
        if (oneGroup) who.disabled = true;
        who.value = groups.size && !oneGroup ? "shown" : "all";
    }

    sortGroups() {
        const byName = (a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true });
        const bySize = (a, b) => b.size - a.size;
        const orders = {
            size: (a, b) => bySize(a, b) || byName(a, b),
            name: byName,
            // Groups without dates have an infinite year, so they come last.
            earliest: (a, b) => (a.year === b.year ? bySize(a, b) : a.year - b.year),
        };
        const order = orders[this.$(".fn3d-sort").value];
        const list = this.$(".fn3d-groups");
        const info = (group) => this.groupInfo.get(group.dataset.group);
        list.append(...[...list.children].sort((a, b) => order(info(a), info(b))));
        list.scrollTop = 0;
    }

    /** Shows only these groups, and ticks them in the list. */
    async drawGroups(names) {
        clearTimeout(this.drawTimer);
        this.shownGroups = new Set(names);
        for (const group of this.root.querySelectorAll(".fn3d-group")) {
            const shown = this.shownGroups.has(group.dataset.group);
            group.classList.toggle("fn3d-current", shown);
            group.querySelector("input").checked = shown;
        }
        this.colourGroups();
        const data = this.data;
        const lib = await loadThree();
        // Something else may have been asked for while three.js was loading.
        if (!this.root || this.data !== data) return;
        this.scene?.destroy();
        this.scene = null;
        this.$(".fn3d-popup").hidden = true;
        this.$(".fn3d-find-name .fn3d-found").textContent = "";
        this.$(".fn3d-chart").hidden = !this.shownGroups.size;
        if (!this.shownGroups.size) return;
        this.fitChart();
        const several = this.shownGroups.size > 1;
        const colourOf = several ? (profile) => this.groupColours.get(profile.group) || OTHER_COLOUR : null;
        const graph = data.graphOf(this.shownGroups, this.$(".fn3d-bio").checked);
        this.scene = new NetworkScene(lib, this.$(".fn3d-graph"), graph, colourOf, (profile, family) =>
            this.showCard(profile, family)
        );
    }

    /** Gives the groups shown a colour each while there are any left; a group keeps its colour as long as it's shown. */
    colourGroups() {
        for (const name of this.groupColours.keys()) if (!this.shownGroups.has(name)) this.groupColours.delete(name);
        const used = new Set(this.groupColours.values());
        const free = GROUP_COLOURS.filter((colour) => !used.has(colour));
        for (const name of this.shownGroups) {
            if (!free.length) break;
            if (!this.groupColours.has(name)) this.groupColours.set(name, free.shift());
        }
        const several = this.shownGroups.size > 1;
        for (const group of this.root.querySelectorAll(".fn3d-group")) {
            const dot = group.querySelector(".fn3d-dot");
            dot.classList.toggle("fn3d-off", !several || !this.shownGroups.has(group.dataset.group));
            dot.style.background = this.groupColours.get(group.dataset.group) || OTHER_COLOUR;
        }
        const entry = (colour, text) => `<span><b class="fn3d-dot" style="background:${colour}"></b> ${text}</span>`;
        this.$(".fn3d-dot-legend").innerHTML = several ? entry(OTHER_COLOUR, "other groups") : "";
    }

    /**
     * Makes the graph end at the bottom of the window, so that all of it can be seen. If the boxes and groups above leave
     * too little room for that, it fills the window once it's scrolled to.
     */
    fitChart() {
        const chart = this.$(".fn3d-chart");
        if (chart.hidden || document.fullscreenElement) return;
        const left = innerHeight - (chart.getBoundingClientRect().top + scrollY) - CHART_MARGIN;
        const height = left >= MIN_CHART_HEIGHT ? left : Math.max(innerHeight - PAGE_HEADER - CHART_MARGIN * 2, 420);
        chart.style.setProperty("--fn3d-height", `${Math.round(height)}px`);
    }

    /** Adds a group to the graph, or takes it out. */
    toggleGroup(name, on) {
        if (on) this.shownGroups.add(name);
        else this.shownGroups.delete(name);
        // Waits a moment, so that ticking several groups in a row draws them once.
        clearTimeout(this.drawTimer);
        this.drawTimer = setTimeout(() => this.drawGroups(this.shownGroups), 500);
    }

    findGroup(text) {
        const found = this.$(".fn3d-find-group .fn3d-found");
        const id = normaliseId(text);
        if (!id) return;
        const person = this.data.byName.get(id);
        const groups = [...this.root.querySelectorAll(".fn3d-group")];
        for (const group of groups) group.classList.toggle("fn3d-match", group.dataset.group === person?.group);
        if (person?.group) {
            found.textContent = `In the group ${this.groupInfo.get(person.group).label}.`;
            groups.find((g) => g.dataset.group === person.group).scrollIntoView({ block: "nearest" });
            return;
        }
        const wanted = id.toLowerCase();
        const mentions = [...this.data.people.values()].filter(
            (p) =>
                p !== person &&
                String(p.bio || "")
                    .toLowerCase()
                    .replaceAll(" ", "_")
                    .includes(wanted)
        );
        found.textContent =
            (person ? "Found, but not connected to anyone else here." : "Not among the people found.") +
            (mentions.length ? ` Mentioned in the biography of ${mentions.map((p) => p.Name).join(", ")}.` : "");
    }

    /** Yellow for the birth surname, pale yellow for another surname, blue when all the words are in the full name. */
    findName(text) {
        const wanted = words(text);
        const phrase = wanted.join(" ");
        const count = this.scene.highlight((p) => {
            if (!phrase) return "";
            if (words(p.LastNameAtBirth).join(" ") === phrase) return "fn3d-hit";
            const others = [p.LastNameCurrent, ...String(p.LastNameOther || "").split(",")];
            if (others.some((name) => words(name).join(" ") === phrase)) return "fn3d-hit-other";
            const all = words([displayName(p), p.RealName, ...others].join(" "));
            return wanted.every((word) => all.includes(word)) ? "fn3d-hit-words" : "";
        });
        this.$(".fn3d-find-name .fn3d-found").textContent = phrase ? `${count} found` : "";
    }

    /** Shows a person's details, with their close family, each of whom can be gone to. */
    showCard(profile, family) {
        const card = this.$(".fn3d-popup");
        card.hidden = !profile;
        if (!profile) return;
        const element = (tag, className, ...content) => {
            const made = document.createElement(tag);
            made.className = className;
            made.append(...content);
            return made;
        };
        const close = element("button", "fn3d-card-close", "×");
        close.type = "button";
        close.title = "Close";
        close.ariaLabel = "Close";
        close.addEventListener("click", () => this.scene.select(-1));
        const link = element("a", "", profile.Name);
        link.href = `https://www.wikitree.com/wiki/${encodeURIComponent(profile.Name)}`;
        link.target = "_blank";
        link.rel = "noopener";
        card.replaceChildren(close, element("div", "fn3d-card-name", displayName(profile)), link);

        const facts = element("dl", "");
        const add = (label, ...content) => facts.append(element("dt", "", label), element("dd", "", ...content));
        for (const [label, field] of [
            ["Born", "Birth"],
            ["Died", "Death"],
        ]) {
            const text = [dateText(profile[`${field}Date`]), profile[`${field}Location`]].filter(Boolean).join(", ");
            if (text) add(label, text);
        }
        for (const [one, many, people] of [
            ["Parent", "Parents", family.parents],
            ["Spouse", "Spouses", family.spouses],
            ["Child", "Children", family.children],
        ]) {
            if (!people.length) continue;
            const buttons = people.map((person) => {
                const button = element("button", "fn3d-relative", displayName(person.profile));
                button.type = "button";
                button.title = `Go to ${person.profile.Name}`;
                button.addEventListener("click", () => this.scene.select(person.index, true));
                return button;
            });
            add(people.length === 1 ? one : many, ...buttons);
        }
        if (this.data.groups.size > 1) add("Group", this.groupInfo.get(profile.group)?.label || "none");
        card.append(facts);
        card.scrollTop = 0;
    }
};
