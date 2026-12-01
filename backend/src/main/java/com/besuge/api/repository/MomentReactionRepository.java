package com.besuge.api.repository;

import com.besuge.api.model.MomentReactionEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MomentReactionRepository extends JpaRepository<MomentReactionEntity, Long> {
    Optional<MomentReactionEntity> findByMomentIdAndUserId(Long momentId, Long userId);
    List<MomentReactionEntity> findByMomentId(Long momentId);
}
