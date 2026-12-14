(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }
    root.SplitSmartCategoryReview = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    const EXPENSE_CATEGORIES = [
        "Bills & Utilities",
        "Entertainment",
        "Food & Dining",
        "Groceries",
        "Health & Fitness",
        "Miscellaneous",
        "Shopping",
        "Subscriptions",
        "Transportation",
        "Travel"
    ];

    function canRecordExpense(suggestionState, reviewedCategory) {
        if (suggestionState !== "uncertain") return true;
        return EXPENSE_CATEGORIES.includes(reviewedCategory);
    }

    function chosenCategory(suggestionState, reviewedCategory) {
        if (suggestionState !== "uncertain") return null;
        if (!EXPENSE_CATEGORIES.includes(reviewedCategory)) return null;
        return reviewedCategory;
    }

    function groupExpensePayload(description, amount, payerId, suggestionState, reviewedCategory) {
        const body = {
            description: description,
            amount: amount,
            payerId: payerId
        };
        const category = chosenCategory(suggestionState, reviewedCategory);
        if (category) body.category = category;
        return body;
    }

    function personalExpensePayload(description, amount, suggestionState, reviewedCategory) {
        const body = {
            description: description,
            amount: amount
        };
        const category = chosenCategory(suggestionState, reviewedCategory);
        if (category) body.category = category;
        return body;
    }

    function historyCategoryText(category) {
        return typeof category === "string" && category.trim() ? category.trim() : "";
    }

    function uncertainPrompt(category) {
        return "Finny is not confident about a category. The closest match is " +
            category +
            ". Select a category below before recording. Finny's guess is not saved automatically. The category you choose is saved with the expense.";
    }

    function confidentPrompt(category, day) {
        return "Finny's machine-learning suggestion: " +
            category +
            ". Based on " +
            day +
            ". This suggestion is not saved.";
    }

    return {
        EXPENSE_CATEGORIES: EXPENSE_CATEGORIES,
        canRecordExpense: canRecordExpense,
        groupExpensePayload: groupExpensePayload,
        personalExpensePayload: personalExpensePayload,
        historyCategoryText: historyCategoryText,
        uncertainPrompt: uncertainPrompt,
        confidentPrompt: confidentPrompt
    };
});
