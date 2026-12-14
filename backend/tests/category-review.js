const review = require("../../frontend/js/categoryReview.js");

const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

const categories = review.EXPENSE_CATEGORIES;

check(
    "the review list keeps the ten classifier categories",
    categories.length === 10 &&
    categories.includes("Subscriptions") &&
    categories.includes("Food & Dining") &&
    categories.includes("Bills & Utilities") &&
    categories.includes("Transportation")
);

check(
    "a confident suggestion can be recorded without choosing a category",
    review.canRecordExpense("ready", "") === true
);

check(
    "an idle form can be recorded without a suggestion",
    review.canRecordExpense("idle", "") === true &&
    review.canRecordExpense("loading", "") === true &&
    review.canRecordExpense("error", "") === true
);

check(
    "an uncertain suggestion blocks recording until a real category is selected",
    review.canRecordExpense("uncertain", "") === false &&
    review.canRecordExpense("uncertain", "Not a category") === false &&
    review.canRecordExpense("uncertain", "shopping") === false &&
    review.canRecordExpense("uncertain", " Shopping ") === false
);

check(
    "each existing category unlocks an uncertain suggestion",
    categories.every(category => review.canRecordExpense("uncertain", category))
);

check(
    "confident and idle saves omit the category",
    (() => {
        const groupBody = review.groupExpensePayload(
            "Netflix monthly subscription",
            15.99,
            23,
            "ready",
            "Subscriptions"
        );
        const personalBody = review.personalExpensePayload(
            "Netflix monthly subscription",
            15.99,
            "ready",
            "Subscriptions"
        );
        const idleBody = review.groupExpensePayload("Dinner", 12, 23);
        return !Object.prototype.hasOwnProperty.call(groupBody, "category") &&
            !Object.prototype.hasOwnProperty.call(groupBody, "predicted_category") &&
            !Object.prototype.hasOwnProperty.call(personalBody, "category") &&
            !Object.prototype.hasOwnProperty.call(idleBody, "category") &&
            Object.keys(groupBody).join(",") === "description,amount,payerId";
    })()
);

check(
    "an uncertain review sends only the chosen category",
    (() => {
        const groupBody = review.groupExpensePayload(
            "qqqq zzz expense note",
            20,
            23,
            "uncertain",
            "Groceries"
        );
        const personalBody = review.personalExpensePayload(
            "qqqq zzz expense note",
            20,
            "uncertain",
            "Shopping"
        );
        const blocked = review.groupExpensePayload(
            "qqqq zzz expense note",
            20,
            23,
            "uncertain",
            "Food"
        );
        return groupBody.category === "Groceries" &&
            personalBody.category === "Shopping" &&
            !Object.prototype.hasOwnProperty.call(groupBody, "predicted_category") &&
            !Object.prototype.hasOwnProperty.call(blocked, "category");
    })()
);

check(
    "history shows a saved category and hides a blank one",
    review.historyCategoryText("Groceries") === "Groceries" &&
    review.historyCategoryText("  Travel  ") === "Travel" &&
    review.historyCategoryText("") === "" &&
    review.historyCategoryText(null) === "" &&
    review.historyCategoryText(undefined) === ""
);

check(
    "uncertain copy says the guess is not automatic and the choice is saved",
    review.uncertainPrompt("Shopping").includes("not saved automatically") &&
    review.uncertainPrompt("Shopping").includes("category you choose is saved") &&
    review.confidentPrompt("Subscriptions", "Monday").includes("Subscriptions") &&
    review.confidentPrompt("Subscriptions", "Monday").includes("not saved")
);

const failed = checks.filter(item => !item.ok);
if (failed.length) {
    console.error(`${failed.length} category review check(s) failed`);
    process.exit(1);
}
console.log(`${checks.length} category review checks passed`);
