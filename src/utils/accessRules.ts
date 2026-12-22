/**
 * Rules deciding which terminals AI clients may use (Issue #22). Pure functions; the settings,
 * the tools and the tests share them.
 */

export type TabAccess = 'allow' | 'block';

export interface AccessRule {
    /** profile / group: `value` is the id. match: `value` is a pattern, see compileMatch. */
    kind: 'profile' | 'group' | 'match';
    value: string;
    /** Shown when the profile or group no longer exists */
    name?: string;
    access: TabAccess;
}

/** What rules look at. Terminal titles are left out on purpose: any program can change them. */
export interface AccessSubject {
    profileId?: string;
    /** The profile's group and its parent groups */
    groupIds: string[];
    type?: string;
    /** Profile name, group names, name given to the tab by the user, host, user@host, user@host:port */
    texts: string[];
}

export interface ProfileGroupLike {
    id: string;
    name?: string;
    parentGroupId?: string;
}

/**
 * `/regex/flags`; text with `*` or `?` as wildcards for a whole name or address; anything else is a
 * case-insensitive part of one. A connection type (ssh, local, telnet, serial) matches that type.
 */
export function compileMatch(pattern: string | undefined): { test?: (subject: AccessSubject) => boolean; error?: string } {
    const text = (pattern || '').trim();
    if (!text) {
        return {};
    }
    const regex = /^\/(.+)\/([a-z]*)$/i.exec(text);
    if (regex) {
        try {
            // g and y make test() depend on the previous call
            const compiled = new RegExp(regex[1], regex[2].replace(/[gy]/g, ''));
            return { test: subject => [...subject.texts, subject.type || ''].some(value => value !== '' && compiled.test(value)) };
        } catch (error: any) {
            return { error: String(error?.message || error) };
        }
    }
    if (/[*?]/.test(text)) {
        const source = text.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.');
        const compiled = new RegExp(`^${source}$`, 'is');
        // A lone * also covers terminals without a name
        return { test: subject => /^\*+$/.test(text) || subject.texts.some(value => compiled.test(value)) };
    }
    const needle = text.toLowerCase();
    return {
        test: subject => subject.type?.toLowerCase() === needle || subject.texts.some(value => value.toLowerCase().includes(needle))
    };
}

export function ruleApplies(rule: AccessRule, subject: AccessSubject): boolean {
    if (!rule?.value) {
        return false;
    }
    switch (rule.kind) {
        case 'profile':
            return rule.value === subject.profileId;
        case 'group':
            return subject.groupIds.includes(rule.value);
        case 'match': {
            const { test, error } = compileMatch(rule.value);
            // A mistyped pattern must not open what it was meant to block
            return error ? rule.access === 'block' : !!test?.(subject);
        }
        default:
            return false;
    }
}

/** A rule for the very profile decides; among the others "block" beats "allow". */
export function decideAccess(rules: AccessRule[], subject: AccessSubject): TabAccess | undefined {
    const matching = rules.filter(rule => ruleApplies(rule, subject));
    const own = matching.filter(rule => rule.kind === 'profile');
    const deciding = own.length ? own : matching;
    if (!deciding.length) {
        return undefined;
    }
    return deciding.some(rule => rule.access !== 'allow') ? 'block' : 'allow';
}

/** A group and its parents, nearest first. */
export function groupChain(groupId: string | undefined, groups: ProfileGroupLike[]): ProfileGroupLike[] {
    const chain: ProfileGroupLike[] = [];
    let current = groupId;
    while (current && !chain.some(group => group.id === current)) {
        const group = groups.find(candidate => candidate.id === current);
        // Imported profiles use the group name itself instead of an id
        chain.push(group || { id: current, name: current });
        current = group?.parentGroupId;
    }
    return chain;
}

/** `profiles`: the profile a terminal was opened with and, if it still exists, its current definition. */
export function describeSubject(profiles: any[], groups: ProfileGroupLike[], givenNames: string[] = []): AccessSubject {
    const texts = new Set<string>();
    const groupIds = new Set<string>();
    const add = (value: any) => {
        if (typeof value === 'string' && value) {
            texts.add(value);
        }
    };
    givenNames.forEach(add);
    const present = profiles.filter(Boolean);
    for (const profile of present) {
        add(profile.name);
        const { host, user, port } = profile.options || {};
        if (host) {
            add(String(host));
            if (user) {
                add(`${user}@${host}`);
            }
            if (port) {
                add(`${host}:${port}`);
                if (user) {
                    add(`${user}@${host}:${port}`);
                }
            }
        }
        for (const group of groupChain(profile.group, groups)) {
            groupIds.add(group.id);
            add(group.name);
        }
    }
    return {
        profileId: present.find(profile => profile.id)?.id,
        type: present.find(profile => profile.type)?.type,
        groupIds: Array.from(groupIds),
        texts: Array.from(texts)
    };
}
