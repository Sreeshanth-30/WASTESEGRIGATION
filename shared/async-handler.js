/**
 * shared/async-handler.js — Express async error wrapper.
 *
 * Eliminates the repeated try/catch + console.error + res.status(500)
 * pattern found in every route handler in server.js.
 */
function asyncHandler(fn) {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch((err) => {
            console.error(err);
            res.status(500).json({ error: err.message });
        });
    };
}

module.exports = { asyncHandler };
