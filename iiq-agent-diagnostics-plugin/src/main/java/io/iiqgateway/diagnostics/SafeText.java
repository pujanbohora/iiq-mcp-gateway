package io.iiqgateway.diagnostics;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.regex.Pattern;

import sailpoint.tools.Message;

/**
 * Shortens free text and masks things that look like credentials.
 * Masking is a safety net for text written by other systems; it cannot recognise every secret.
 */
final class SafeText {

    static final int MAX_TEXT = 1000;
    static final int MAX_STACK = 6000;
    static final int MAX_MESSAGES = 10;
    private static final String MASK = "[masked]";

    /** scheme://user:password@host */
    private static final Pattern URL_LOGIN = Pattern.compile("(://[^\\s/:@]+:)[^\\s/@]+@");
    /** Authorization: Bearer abc */
    private static final Pattern AUTH_SCHEME = Pattern.compile("(?i)\\b(Bearer|Basic)\\s+[A-Za-z0-9+/=._~-]{6,}");
    /** password=abc, "client_secret": "abc def", accessToken: abc */
    private static final Pattern KEY_VALUE = Pattern.compile(
            "(?i)([\\w.-]*(?:passw(?:or)?d|pwd|secret|token|api[_-]?key|credential)[\\w.-]*[\"']?\\s*[=:]\\s*)"
                    + "(?:\"[^\"]*\"|'[^']*'|[^\\s,;&}\\])]+)");

    private SafeText() {
    }

    /** Masks and shortens one value. Returns null for null. */
    static String clean(String text) {
        return clean(text, MAX_TEXT);
    }

    /** Like {@link #clean(String)}, with room for a stack trace. */
    static String stack(String text) {
        return clean(text, MAX_STACK);
    }

    private static String clean(String text, int max) {
        if (text == null) return null;
        String out = URL_LOGIN.matcher(text).replaceAll("$1" + MASK + "@");
        out = AUTH_SCHEME.matcher(out).replaceAll("$1 " + MASK);
        out = KEY_VALUE.matcher(out).replaceAll("$1" + MASK);
        return out.length() > max ? out.substring(0, max) + "..." : out;
    }

    /** Localized, masked text of the first {@value #MAX_MESSAGES} messages, plus a count of the rest. */
    static List<String> messages(List<Message> messages) {
        List<String> out = new ArrayList<>();
        if (messages == null) return out;
        for (Message message : messages) {
            if (message == null) continue;
            if (out.size() == MAX_MESSAGES) {
                out.add((messages.size() - MAX_MESSAGES) + " more not shown");
                break;
            }
            String text = message.getLocalizedMessage();
            out.add(clean(text == null ? message.getKey() : text));
        }
        return out;
    }

    /** ISO 8601 in UTC, or null. */
    static String time(Date date) {
        return date == null ? null : date.toInstant().toString();
    }
}
