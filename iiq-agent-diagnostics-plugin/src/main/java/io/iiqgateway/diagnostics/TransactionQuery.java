package io.iiqgateway.diagnostics;

import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Date;

import sailpoint.object.ProvisioningTransaction;

/** Validated search input. Messages of the IllegalArgumentExceptions are safe to return to the caller. */
final class TransactionQuery {

    static final int DEFAULT_LIMIT = 10;
    static final int MAX_LIMIT = 50;

    final ProvisioningTransaction.Status status;
    /** True when only transactions with a scheduled retry are wanted. IIQ 8.0 stores those as Pending. */
    final boolean retryOnly;
    final String identityName;
    final String application;
    final Date since;
    final int limit;

    private TransactionQuery(ProvisioningTransaction.Status status, boolean retryOnly, String identityName,
                             String application, Date since, int limit) {
        this.status = status;
        this.retryOnly = retryOnly;
        this.identityName = identityName;
        this.application = application;
        this.since = since;
        this.limit = limit;
    }

    /**
     * Checks raw query parameters. Blank values count as absent.
     *
     * @throws IllegalArgumentException when a value is not allowed; the message does not repeat the value
     */
    static TransactionQuery parse(String status, String identityName, String application, String since, String limit) {
        String wanted = blankToNull(status);
        ProvisioningTransaction.Status parsed = null;
        boolean retryOnly = false;
        if (wanted != null) {
            switch (wanted.toLowerCase(java.util.Locale.ROOT)) {
                case "failed": parsed = ProvisioningTransaction.Status.Failed; break;
                case "pending": parsed = ProvisioningTransaction.Status.Pending; break;
                case "retry": parsed = ProvisioningTransaction.Status.Pending; retryOnly = true; break;
                case "success":
                case "committed": parsed = ProvisioningTransaction.Status.Success; break;
                default: throw new IllegalArgumentException("status must be Failed, Retry, Pending, Committed or Success");
            }
        }
        return new TransactionQuery(parsed, retryOnly, blankToNull(identityName), blankToNull(application),
                parseSince(blankToNull(since)), parseLimit(blankToNull(limit)));
    }

    private static Date parseSince(String value) {
        if (value == null) return null;
        try {
            return Date.from(OffsetDateTime.parse(value).toInstant());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("since must be an ISO 8601 time such as 2026-12-01T00:00:00Z");
        }
    }

    private static int parseLimit(String value) {
        if (value == null) return DEFAULT_LIMIT;
        try {
            int n = Integer.parseInt(value);
            if (n >= 1 && n <= MAX_LIMIT) return n;
        } catch (NumberFormatException e) {
            // reported below
        }
        throw new IllegalArgumentException("limit must be a number from 1 to " + MAX_LIMIT);
    }

    private static String blankToNull(String value) {
        return value == null || value.trim().isEmpty() ? null : value.trim();
    }
}
