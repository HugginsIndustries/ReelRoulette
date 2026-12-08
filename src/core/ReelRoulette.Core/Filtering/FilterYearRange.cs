namespace ReelRoulette.Core.Filtering;

/// <summary>
/// The years a year filter keeps, from its first year to its last, each end included, with either end open. An item
/// without a year is outside every range, as a file without a date is outside every date range.
/// </summary>
public sealed record FilterYearRange
{
    private FilterYearRange()
    {
    }

    /// <summary>The first year the range keeps, or null for no first year.</summary>
    public int? From { get; private init; }

    /// <summary>The last year the range keeps, or null for no last year.</summary>
    public int? To { get; private init; }

    /// <summary>A range from <paramref name="from"/> to <paramref name="to"/>, or null when it has neither end or ends before it starts.</summary>
    public static FilterYearRange? Of(int? from, int? to)
    {
        return (from, to) switch
        {
            (null, null) => null,
            (int first, int last) when last < first => null,
            _ => new FilterYearRange { From = from, To = to }
        };
    }
}
