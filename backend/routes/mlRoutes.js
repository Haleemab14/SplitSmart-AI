const express = require("express");

const router = express.Router();

const WEEKDAYS = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday"
];
const ACCEPTED_MODEL = "tfidf_linear_svc";
const REQUEST_TIMEOUT_MS = 60000;

function unavailable(res) {
    return res.status(503).json({
        success: false,
        message: "Category suggestions are unavailable right now. You can still record the expense."
    });
}

function notConfigured(res) {
    return res.status(503).json({
        success: false,
        message: "The category service is not configured."
    });
}

function serviceToken() {
    const value = process.env.ML_SERVICE_TOKEN;
    if (typeof value !== "string") return null;
    const token = value.trim();
    return token || null;
}

function invalid(res) {
    return res.status(400).json({
        success: false,
        message: "Enter a description, a positive amount, and a weekday."
    });
}

function canonicalWeekday(value) {
    if (typeof value !== "string") return null;
    const key = value.trim().toLowerCase();
    return WEEKDAYS.find(day => day.toLowerCase() === key) || null;
}

function readExpense(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    if (typeof body.description !== "string") return null;

    const description = body.description.trim().replace(/\s+/g, " ");
    const amount = body.amount;
    const day = canonicalWeekday(body.day_of_week);
    const cents = typeof amount === "number" ? Math.round(amount * 100) : 0;

    if (
        !description ||
        description.length > 120 ||
        typeof amount !== "number" ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > 1000000 ||
        cents < 1 ||
        !day
    ) {
        return null;
    }

    return {
        description,
        amount,
        day_of_week: day
    };
}

function predictUrl() {
    const configured = process.env.ML_SERVICE_URL;
    if (typeof configured !== "string" || !configured.trim()) return null;

    let parsed;
    try {
        parsed = new URL(configured.trim());
    } catch (error) {
        return null;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;

    return new URL("/predict", parsed.origin);
}

function unitInterval(value) {
    return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1;
}

function acceptedSuggestion(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

    const category = typeof payload.predicted_category === "string"
        ? payload.predicted_category.trim()
        : "";

    if (
        !category ||
        category.length > 80 ||
        /[\u0000-\u001f]/.test(category) ||
        payload.model_name !== ACCEPTED_MODEL ||
        typeof payload.model_version !== "string" ||
        !payload.model_version.trim() ||
        payload.model_version.length > 120 ||
        /[\u0000-\u001f]/.test(payload.model_version) ||
        !unitInterval(payload.validation_accuracy) ||
        !unitInterval(payload.validation_macro_f1) ||
        !unitInterval(payload.validation_weighted_f1)
    ) {
        return null;
    }

    const suggestion = {
        predicted_category: category,
        model_name: payload.model_name,
        model_version: payload.model_version,
        validation_accuracy: payload.validation_accuracy,
        validation_macro_f1: payload.validation_macro_f1,
        validation_weighted_f1: payload.validation_weighted_f1
    };

    if (Object.prototype.hasOwnProperty.call(payload, "prediction_score")) {
        if (
            typeof payload.prediction_score !== "number" ||
            !Number.isFinite(payload.prediction_score)
        ) {
            return null;
        }
        suggestion.prediction_score = payload.prediction_score;
    }

    return suggestion;
}

router.post("/predict-category", async (req, res) => {
    const expense = readExpense(req.body);
    if (!expense) return invalid(res);

    const target = predictUrl();
    if (!target) return unavailable(res);

    const token = serviceToken();
    if (!token) return notConfigured(res);

    try {
        const response = await fetch(target, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Authorization": `Bearer ${token}`
            },
            body: JSON.stringify(expense),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            redirect: "error"
        });

        if (!response.ok) {
            console.error(`ML category service returned HTTP ${response.status}.`);
            return unavailable(res);
        }

        let payload;
        try {
            payload = await response.json();
        } catch (error) {
            console.error("ML category service returned invalid JSON.");
            return unavailable(res);
        }

        const suggestion = acceptedSuggestion(payload);
        if (!suggestion) {
            console.error("ML category service returned an invalid prediction payload.");
            return unavailable(res);
        }

        return res.json({
            success: true,
            source: "Finny",
            day_of_week: expense.day_of_week,
            ...suggestion
        });
    } catch (error) {
        const reason = error && (error.code || error.name)
            ? String(error.code || error.name).slice(0, 80)
            : "UnknownError";
        console.error(`ML category request failed: ${reason}.`);
        return unavailable(res);
    }
});

module.exports = router;
