(function initGroupCreate(root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }

    root.parseMemberNames = api.parseMemberNames;
    root.buildGroupCreateRequest = api.buildGroupCreateRequest;
    root.mountCreateGroupForm = api.mountCreateGroupForm;
})(typeof window !== "undefined" ? window : globalThis, function groupCreateFactory() {
    const OWNER_REQUIRED = "Choose which listed member is you. Similar names are not linked automatically.";

    function memberKey(name) {
        return String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    }

    function cleanMemberName(name) {
        return String(name || "").trim().replace(/\s+/g, " ");
    }

    function parseMemberNames(text) {
        return String(text || "")
            .split(",")
            .map(cleanMemberName)
            .filter(Boolean);
    }

    function buildGroupCreateRequest(input) {
        const source = input || {};
        const name = cleanMemberName(source.name);
        const members = Array.isArray(source.members)
            ? source.members.map(cleanMemberName).filter(Boolean)
            : parseMemberNames(source.membersText);

        if (!name || members.length === 0) {
            return {
                ok: false,
                message: "Enter a group name and at least one member."
            };
        }

        if (name.length > 100) {
            return {
                ok: false,
                message: "Enter a group name and at least one member."
            };
        }

        if (members.length > 20) {
            return {
                ok: false,
                message: "A group can have up to 20 members."
            };
        }

        if (members.some(member => member.length > 60)) {
            return {
                ok: false,
                message: "Enter a group name and valid member names."
            };
        }

        const keys = members.map(memberKey);
        if (keys.some((key, index) => keys.indexOf(key) !== index)) {
            return {
                ok: false,
                message: "Each member needs a distinct name so your account can be linked to one member."
            };
        }

        const matches = members.filter(member => memberKey(member) === memberKey(source.ownerMember));

        if (matches.length !== 1) {
            return {
                ok: false,
                message: OWNER_REQUIRED
            };
        }

        return {
            ok: true,
            body: {
                name,
                members,
                ownerMember: matches[0]
            }
        };
    }

    function mountCreateGroupForm(groupsList, handlers) {
        if (!groupsList || document.getElementById("createGroupForm")) {
            return null;
        }

        const notify = handlers && typeof handlers.showMessage === "function"
            ? handlers.showMessage
            : function fallbackMessage(container, message) {
                const note = document.createElement("p");
                note.className = "group-message";
                note.textContent = message;
                container.appendChild(note);
            };

        const form = document.createElement("form");
        form.className = "create-group-form";
        form.id = "createGroupForm";
        form.noValidate = true;

        const heading = document.createElement("h3");
        heading.textContent = "Create a new group";

        const groupNameInput = document.createElement("input");
        groupNameInput.className = "group-input";
        groupNameInput.type = "text";
        groupNameInput.name = "name";
        groupNameInput.placeholder = "Group name";
        groupNameInput.maxLength = 100;
        groupNameInput.required = true;
        groupNameInput.setAttribute("aria-label", "Group name");

        const membersInput = document.createElement("input");
        membersInput.className = "group-input";
        membersInput.type = "text";
        membersInput.name = "members";
        membersInput.placeholder = "Friend names, separated by commas";
        membersInput.required = true;
        membersInput.setAttribute("aria-label", "Member names");

        const help = document.createElement("small");
        help.textContent = "Include your own name. Example: Alex, Sam, Jordan";

        const ownerLabel = document.createElement("label");
        ownerLabel.className = "create-group-owner";
        ownerLabel.htmlFor = "createGroupOwner";

        const ownerCaption = document.createElement("span");
        ownerCaption.textContent = "Which member are you?";

        const ownerSelect = document.createElement("select");
        ownerSelect.className = "group-input create-group-owner-select";
        ownerSelect.id = "createGroupOwner";
        ownerSelect.name = "ownerMember";
        ownerSelect.required = true;
        ownerSelect.setAttribute("aria-required", "true");

        function refreshOwnerChoices() {
            const names = parseMemberNames(membersInput.value);
            const previous = ownerSelect.value;
            ownerSelect.replaceChildren();

            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "Select your name";
            ownerSelect.appendChild(placeholder);

            names.forEach(memberName => {
                const option = document.createElement("option");
                option.value = memberName;
                option.textContent = memberName;
                ownerSelect.appendChild(option);
            });

            if (names.includes(previous)) {
                ownerSelect.value = previous;
            }
        }

        membersInput.addEventListener("input", refreshOwnerChoices);
        refreshOwnerChoices();

        ownerLabel.append(ownerCaption, ownerSelect);

        const submitButton = document.createElement("button");
        submitButton.className = "button button-soft";
        submitButton.type = "submit";
        submitButton.textContent = "Create group";

        const cancelButton = document.createElement("button");
        cancelButton.className = "button button-soft";
        cancelButton.type = "button";
        cancelButton.textContent = "Cancel";
        cancelButton.addEventListener("click", () => {
            form.remove();
        });

        form.append(
            heading,
            groupNameInput,
            membersInput,
            help,
            ownerLabel,
            submitButton,
            cancelButton
        );

        groupsList.prepend(form);

        form.addEventListener("submit", async event => {
            event.preventDefault();

            const request = buildGroupCreateRequest({
                name: groupNameInput.value,
                membersText: membersInput.value,
                ownerMember: ownerSelect.value
            });

            const staleMessage = form.querySelector(".group-message");
            if (staleMessage) {
                staleMessage.remove();
            }

            if (!request.ok) {
                notify(form, request.message, true);
                ownerSelect.focus();
                return;
            }

            if (!handlers || typeof handlers.onCreate !== "function") {
                return;
            }

            submitButton.disabled = true;

            try {
                await handlers.onCreate(request.body);
            } catch (error) {
                notify(form, error.message, true);
                submitButton.disabled = false;
            }
        });

        return form;
    }

    return {
        parseMemberNames,
        buildGroupCreateRequest,
        mountCreateGroupForm
    };
});
