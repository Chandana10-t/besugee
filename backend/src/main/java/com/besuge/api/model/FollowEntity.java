package com.besuge.api.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "follows",
    uniqueConstraints = {
        @UniqueConstraint(name = "uq_follows_pair", columnNames = {"follower_id", "target_id"})
    },
    indexes = {
        @Index(name = "idx_follows_target", columnList = "target_id")
    }
)
public class FollowEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "follower_id", nullable = false, foreignKey = @ForeignKey(name = "fk_follows_follower"))
    private UserEntity follower;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "target_id", nullable = false, foreignKey = @ForeignKey(name = "fk_follows_target"))
    private UserEntity target;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    protected void onCreate() {
        createdAt = Instant.now();
    }

    public Long getId() { return id; }
    public UserEntity getFollower() { return follower; }
    public void setFollower(UserEntity follower) { this.follower = follower; }
    public UserEntity getTarget() { return target; }
    public void setTarget(UserEntity target) { this.target = target; }
    public Instant getCreatedAt() { return createdAt; }
}
